/**
 * Pruebas de M7: replay de sesiones grabadas.
 *
 * El contrato que fijan es el de `support/replay.ts`: un `.jsonl` real es guion del modelo y golden
 * a la vez, el loop se ejecuta de verdad y el archivo resultante se compara normalizado. Así, un
 * cambio en el prompt, en el orden de los registros, en el resultado de una tool o en la auditoría
 * deja de ser invisible: o reproduce la grabación o la prueba falla.
 *
 * Los dos escenarios de esta entrega son los del plan (tool simple y aprobación denegada). La
 * extensión instalada queda para cuando el replay tenga su tercer fixture: la composición ya es un
 * parámetro del escenario, así que no exige tocar el runner.
 */
import { assert, assertEquals, assertNotEquals, assertRejects } from "@std/assert"
import type { Component } from "../src/contracts.ts"
import {
  compactionComponent,
  promptComponent,
  type PromptService,
  tokenMeterComponent,
  type ToolDefinition,
} from "../mod.ts"
import "../src/contracts.ts"
import { APPROVAL_DENIED } from "./fixtures/replay/approval-denied.ts"
import { COMPACTION } from "./fixtures/replay/compaction.ts"
import { PROMPT_SECTIONS } from "./fixtures/replay/prompt-sections.ts"
import { SIMPLE_TOOL } from "./fixtures/replay/simple-tool.ts"
import { normalizeSessionLog, replay } from "./support/replay.ts"

/** La tool del primer fixture: suma dos enteros y devuelve el número. */
const addTool: ToolDefinition = {
  name: "add",
  description: "Add two integers",
  execute(input) {
    const { a, b } = input as { a: number; b: number }
    return a + b
  },
}

/** La tool del segundo fixture: declara aprobación y cuenta ejecuciones para probar que no corre. */
function guardedRunCommand(): {
  readonly definition: ToolDefinition
  readonly executions: () => number
} {
  let executions = 0
  return {
    executions: () => executions,
    definition: {
      name: "run_command",
      description: "Run a shell command",
      approval(input) {
        const { command } = input as { command: string }
        return { kind: "shell", summary: `Run ${command}`, details: input }
      },
      execute() {
        executions += 1
        return "ran"
      },
    },
  }
}

Deno.test("el replay reproduce el fixture de una tool simple", async () => {
  const outcome = await replay({ name: "simple-tool", log: SIMPLE_TOOL, tools: [addTool] })

  assertEquals(normalizeSessionLog(outcome.output), normalizeSessionLog(SIMPLE_TOOL))
  assertEquals(outcome.approvals, [])
  assertEquals(
    outcome.events.some((event) => event.type === "approval.requested"),
    false,
  )
})

Deno.test("el replay reproduce una aprobación denegada y no ejecuta la tool", async () => {
  const guard = guardedRunCommand()
  const outcome = await replay({
    name: "approval-denied",
    log: APPROVAL_DENIED,
    tools: [guard.definition],
    approval: { outcome: "denied", reason: "user denied the command" },
  })

  assertEquals(normalizeSessionLog(outcome.output), normalizeSessionLog(APPROVAL_DENIED))
  assertEquals(guard.executions(), 0)
  assertEquals(outcome.approvals, [{ outcome: "denied", reason: "user denied the command" }])

  const requested = outcome.events.find((event) => event.type === "approval.requested")
  assert(requested?.type === "approval.requested")
  assertEquals(requested.request.tool, "run_command")
  const resolved = outcome.events.find((event) => event.type === "approval.resolved")
  assert(resolved?.type === "approval.resolved")
  assertEquals(resolved.outcome, "denied")
  assertEquals(resolved.reason, "user denied the command")
})

Deno.test("el golden detecta una diferencia en el transcript", async () => {
  const outcome = await replay({ name: "drift", log: SIMPLE_TOOL, tools: [addTool] })
  // El golden es el fixture; un cambio de contenido en un mensaje tiene que romper la comparación
  // aunque el guion del modelo se derive del propio fixture.
  const drifted = SIMPLE_TOOL.replace(
    `"role":"assistant","content":"5"`,
    `"role":"assistant","content":"6"`,
  )
  assertEquals(normalizeSessionLog(outcome.output), normalizeSessionLog(SIMPLE_TOOL))
  assertNotEquals(normalizeSessionLog(outcome.output), normalizeSessionLog(drifted))
})

Deno.test("la normalización ignora ids, fechas y orden de claves, pero no el contenido", () => {
  const reidentified = SIMPLE_TOOL
    .replace("9b2f4c1a-6d3e-4f7a-8c5b-0e1d2a3b4c5d", "otra-sesion")
    .replace("2026-10-24T14:31:52.104Z", "2030-01-01T00:00:00.000Z")
    .replaceAll("call-1", "call-99")

  assertEquals(
    normalizeSessionLog(reorderKeys(reidentified)),
    normalizeSessionLog(SIMPLE_TOOL),
  )
  assertNotEquals(
    normalizeSessionLog(SIMPLE_TOOL.replace(`"content":"sum 2 and 3"`, `"content":"sum 3 and 4"`)),
    normalizeSessionLog(SIMPLE_TOOL),
  )
  // Un campo nuevo tampoco se puede colar: la normalización conserva lo que no sabe interpretar.
  assertNotEquals(
    normalizeSessionLog(
      SIMPLE_TOOL.replace(
        `{"role":"assistant","content":"5"}`,
        `{"role":"assistant","content":"5","nota":"nueva"}`,
      ),
    ),
    normalizeSessionLog(SIMPLE_TOOL),
  )
})

Deno.test("el replay falla si el loop no consume el guion entero", async () => {
  const extra =
    `${SIMPLE_TOOL}{"type":"message","id":"e5","parentId":"e4","message":{"role":"assistant","content":"sobra"}}\n`

  await assertRejects(
    () => replay({ name: "guion-de-mas", log: extra, tools: [addTool] }),
    Error,
    "recorded responses",
  )
})

Deno.test("sin decisión declarada, una aprobación grabada se deniega", async () => {
  const guard = guardedRunCommand()
  const outcome = await replay({
    name: "sin-persona",
    log: APPROVAL_DENIED,
    tools: [guard.definition],
  })

  assertEquals(outcome.approvals, [{
    outcome: "denied",
    reason: "the replay fixture records no human decision",
  }])
  assertEquals(guard.executions(), 0)
  // El desenlace seguro se ve en el transcript: el resultado `tool` grabado ya no coincide.
  assertNotEquals(normalizeSessionLog(outcome.output), normalizeSessionLog(APPROVAL_DENIED))
})

Deno.test("el replay rechaza un fixture que el lector del store no puede abrir", async () => {
  // El rol inventado es ilegible para `readSessionFile`: la sesión se aparta y el replay falla con
  // el motivo de la cuarentena, en vez de reproducir un formato que el store ya no acepta.
  const broken = SIMPLE_TOOL.replace(`"role":"user"`, `"role":"human"`)

  await assertRejects(
    () => replay({ name: "ilegible", log: broken, tools: [addTool] }),
    Error,
    "the store cannot read the fixture",
  )
})

/** Reescribe un `.jsonl` invirtiendo el orden de claves de cada registro y de cada objeto anidado. */
function reorderKeys(log: string): string {
  const lines = log.split("\n").filter((line) => line !== "")
  const reordered = lines.map((line) =>
    JSON.stringify(reverseKeys(JSON.parse(line) as Record<string, unknown>))
  )
  return `${reordered.join("\n")}\n`
}

function reverseKeys(value: Record<string, unknown>): Record<string, unknown> {
  const reversed: Record<string, unknown> = {}
  for (const key of Object.keys(value).reverse()) {
    const entry = value[key]
    reversed[key] = typeof entry === "object" && entry !== null && !Array.isArray(entry)
      ? reverseKeys(entry as Record<string, unknown>)
      : entry
  }
  return reversed
}

Deno.test("el replay reproduce un prompt con secciones y un contexto durable", async () => {
  // El contexto y el prompt no son entradas del guion: el fixture los declara y el loop los
  // reescribe. El golden comprueba que se confirman una sola vez, en el mismo orden.
  const clock: Component = {
    inject: ["prompt"],
    provide: [],
    apply: async function* (ctx) {
      const prompt = ctx.get("prompt") as PromptService | undefined
      if (prompt === undefined) throw new Error("prompt service is missing")
      yield prompt.context({ name: "clock", order: 100, text: () => "clock: fixed" })
    },
  }

  const outcome = await replay({
    name: "prompt-sections",
    log: PROMPT_SECTIONS,
    tools: [],
    components: [promptComponent({ identity: "Eres un agente de replay." }), clock],
  })

  assertEquals(normalizeSessionLog(outcome.output), normalizeSessionLog(PROMPT_SECTIONS))
})

Deno.test("el replay reproduce una compactación entre dos peticiones", async () => {
  const outcome = await replay({
    name: "compaction",
    log: COMPACTION,
    tools: [],
    components: [
      promptComponent({ identity: "Base." }),
      tokenMeterComponent(),
      compactionComponent({
        keepRecentTokens: 1,
        summarizer: () => Promise.resolve({ summary: "resumen fijo" }),
      }),
    ],
    afterRun: async (session, index) => {
      if (index !== 1) return
      const compaction = session.service("compaction")
      if (compaction === undefined) throw new Error("compaction service is missing")
      const result = await compaction.compact()
      if (result.status !== "completed") {
        throw new Error(`compaction did not complete: ${result.status}`)
      }
    },
  })

  assertEquals(normalizeSessionLog(outcome.output), normalizeSessionLog(COMPACTION))
})
