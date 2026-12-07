/**
 * Pruebas de M4b: reglas persistentes de aprobación.
 *
 * Dos capas. La primera es el almacén `jsonlApprovalRuleStore` sobre `SessionFileSystem`: altas,
 * bajas, aislamiento por workspace y tolerancia a líneas corruptas. La segunda es la capacidad
 * `approval` con un almacén montado: precedencia, consulta antes de preguntar, persistencia de la
 * decisión `workspace`, revocación y fallo cerrado cuando el almacén no responde.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert"
import { Context } from "../src/contracts.ts"
import {
  type ApprovalAudit,
  approvalComponent,
  type ApprovalPolicy,
  type ApprovalRule,
  approvalRulesComponent,
  type ApprovalRuleStore,
  eventsComponent,
  jsonlApprovalRuleStore,
} from "../mod.ts"
import { approvalInputDigest } from "../src/capabilities/approval-audit.ts"
import "../src/contracts.ts"
import { MemoryRuleStore, MemorySessionFileSystem, nextEvent } from "./support/harness.ts"

const DIGEST = "a".repeat(64)
const NOW = new Date("2026-10-01T00:00:00.000Z")
const RULE = {
  kind: "shell",
  tool: "run_command",
  inputDigest: DIGEST,
  decision: "allow",
} as const

/** Huella del input de un caso JSON; falla la prueba si el valor no lo es. */
async function digestOf(input: unknown): Promise<string> {
  const value = await approvalInputDigest(input)
  assert(value !== undefined, "el input de la prueba debe ser JSON")
  return value
}

function counters(prefix: string): () => string {
  let next = 0
  return () => `${prefix}-${++next}`
}

// --- Almacén sobre SessionFileSystem ---------------------------------------------------------

Deno.test("jsonlApprovalRuleStore exige directorio, workspace y puerto", () => {
  const fileSystem = new MemorySessionFileSystem()
  assertThrows(
    () => jsonlApprovalRuleStore({ directory: "", workspace: "/ws", fileSystem }),
    TypeError,
  )
  assertThrows(
    () => jsonlApprovalRuleStore({ directory: "rules", workspace: "", fileSystem }),
    TypeError,
  )
  assertThrows(
    () =>
      jsonlApprovalRuleStore({
        directory: "rules",
        workspace: "/ws",
        fileSystem: undefined as unknown as MemorySessionFileSystem,
      }),
    TypeError,
  )
})

Deno.test("el store persiste por workspace y revoca", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const store = jsonlApprovalRuleStore({
    directory: "rules",
    workspace: "/ws",
    fileSystem,
    createId: counters("rule"),
    now: () => NOW,
  })
  assertEquals(await store.list(), [])

  const rule = await store.add(RULE)
  assertEquals(rule, {
    id: "rule-1",
    kind: "shell",
    tool: "run_command",
    inputDigest: DIGEST,
    decision: "allow",
    createdAt: NOW.toISOString(),
  })
  assertEquals(await store.list(), [rule])

  // Otra instancia sobre el mismo directorio ve lo persistido; otro workspace no.
  const reopened = jsonlApprovalRuleStore({
    directory: "rules",
    workspace: "/ws",
    fileSystem,
  })
  assertEquals((await reopened.list()).map(({ id }) => id), ["rule-1"])
  const other = jsonlApprovalRuleStore({
    directory: "rules",
    workspace: "/other",
    fileSystem,
  })
  assertEquals(await other.list(), [])

  assertEquals(await store.revoke("rule-1"), true)
  // Revocar dos veces no duplica la baja: la segunda ya no encuentra la regla.
  assertEquals(await store.revoke("rule-1"), false)
  assertEquals(await store.list(), [])
  assertEquals(await reopened.list(), [])
})

Deno.test("el store salta líneas corruptas y reglas de otro workspace", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const valid = {
    type: "rule",
    workspace: "/ws",
    id: "ok",
    kind: "shell",
    inputDigest: DIGEST,
    decision: "allow",
    createdAt: NOW.toISOString(),
  }
  await fileSystem.appendTextFile(
    "rules/rules.jsonl",
    [
      JSON.stringify(valid),
      "not json",
      JSON.stringify({ ...valid, workspace: "/other", id: "other" }),
      JSON.stringify({ ...valid, id: "bad", decision: "maybe" }),
      "",
    ].join("\n"),
  )

  const store = jsonlApprovalRuleStore({ directory: "rules", workspace: "/ws", fileSystem })
  assertEquals((await store.list()).map(({ id }) => id), ["ok"])
})

Deno.test("dos altas concurrentes no intercalan líneas", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const store = jsonlApprovalRuleStore({
    directory: "rules",
    workspace: "/ws",
    fileSystem,
    createId: counters("rule"),
  })

  const [allowed, denied] = await Promise.all([
    store.add({ ...RULE, decision: "allow" }),
    store.add({ ...RULE, decision: "deny" }),
  ])
  assertEquals(
    (await store.list()).map(({ id }) => id).sort(),
    [allowed.id, denied.id].sort(),
  )
  const lines = (fileSystem.text("rules/rules.jsonl") ?? "").trimEnd().split("\n")
  assertEquals(lines.length, 2)
  // Ninguna línea quedó a medias: las dos se pueden volver a leer.
  for (const line of lines) JSON.parse(line)
})

Deno.test("el store rechaza una regla sin huella o con un desenlace desconocido", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const store = jsonlApprovalRuleStore({ directory: "rules", workspace: "/ws", fileSystem })

  await assertRejects(() => store.add({ ...RULE, inputDigest: "" }), TypeError)
  await assertRejects(
    () => store.add({ ...RULE, decision: "maybe" as unknown as "allow" }),
    TypeError,
  )
  assertEquals(await store.list(), [])
})

// --- Capacidad approval con reglas -----------------------------------------------------------

async function rulesContext(
  options: { readonly store?: ApprovalRuleStore; readonly policy?: ApprovalPolicy } = {},
): Promise<Context> {
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  if (options.store !== undefined) {
    await ctx.use(approvalRulesComponent({ store: options.store })).await()
  }
  await ctx.use(approvalComponent({
    policy: options.policy ?? (() => "ask"),
    createId: () => "approval-1",
  })).await()
  return ctx
}

Deno.test("sin almacén solo se ofrece once; con almacén también workspace", async () => {
  const plain = await rulesContext()
  try {
    assertEquals(plain.approval.scopes(), ["once"])
  } finally {
    await plain.fiber.dispose()
  }

  const withStore = await rulesContext({ store: new MemoryRuleStore() })
  try {
    assertEquals(withStore.approval.scopes(), ["once", "workspace"])
  } finally {
    await withStore.fiber.dispose()
  }
})

Deno.test("una regla allow del workspace autoriza sin preguntar", async () => {
  const store = new MemoryRuleStore()
  await store.add({
    kind: "shell",
    tool: "run_command",
    inputDigest: await digestOf({ command: "ls" }),
    decision: "allow",
  })
  const ctx = await rulesContext({ store })
  try {
    const decision = await ctx.approval.authorize({
      sessionId: "s",
      kind: "shell",
      tool: "run_command",
      input: { command: "ls" },
      summary: "Run ls",
    })
    assertEquals(decision.outcome, "allowed")
    assertEquals(decision.reason?.includes("rule-1"), true)
    assertEquals(ctx.approval.pending(), [])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("una regla deny deniega sin preguntar y gana a una allow", async () => {
  const store = new MemoryRuleStore()
  const inputDigest = await digestOf({ command: "rm" })
  await store.add({ kind: "shell", tool: "run_command", inputDigest, decision: "allow" })
  await store.add({ kind: "shell", tool: "run_command", inputDigest, decision: "deny" })
  const ctx = await rulesContext({ store })
  try {
    const decision = await ctx.approval.authorize({
      sessionId: "s",
      kind: "shell",
      tool: "run_command",
      input: { command: "rm" },
      summary: "Run rm",
    })
    assertEquals(decision.outcome, "denied")
    assertEquals(decision.reason?.includes("rule-2"), true)
    assertEquals(ctx.approval.pending(), [])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("la política de código manda sobre las reglas", async () => {
  const store = new MemoryRuleStore()
  const inputDigest = await digestOf({ command: "ls" })
  await store.add({ kind: "shell", tool: "run_command", inputDigest, decision: "deny" })

  // `allow` de la política con una regla `deny`: gana la política.
  const allowing = await rulesContext({ store, policy: () => "allow" })
  try {
    const decision = await allowing.approval.authorize({
      sessionId: "s",
      kind: "shell",
      tool: "run_command",
      input: { command: "ls" },
      summary: "Run ls",
    })
    assertEquals(decision.outcome, "allowed")
    assertEquals(decision.reason, "policy allows shell")
  } finally {
    await allowing.fiber.dispose()
  }

  // `deny` de la política con una regla `allow`: también gana la política.
  const denyingStore = new MemoryRuleStore()
  await denyingStore.add({ kind: "shell", tool: "run_command", inputDigest, decision: "allow" })
  const denying = await rulesContext({ store: denyingStore, policy: () => "deny" })
  try {
    const decision = await denying.approval.authorize({
      sessionId: "s",
      kind: "shell",
      tool: "run_command",
      input: { command: "ls" },
      summary: "Run ls",
    })
    assertEquals(decision.outcome, "denied")
    assertEquals(decision.reason, "policy denies shell")
  } finally {
    await denying.fiber.dispose()
  }
})

Deno.test("una regla de otra operación no se aplica: se pregunta", async () => {
  const store = new MemoryRuleStore()
  await store.add({
    kind: "shell",
    tool: "run_command",
    inputDigest: await digestOf({ command: "ls" }),
    decision: "allow",
  })
  const ctx = await rulesContext({ store })
  try {
    const requested = nextEvent(ctx, "approval.requested")
    const pending = ctx.approval.authorize({
      sessionId: "s",
      kind: "shell",
      tool: "run_command",
      input: { command: "rm" },
      summary: "Run rm",
    })
    const event = await requested
    assert(event.type === "approval.requested")
    assertEquals(ctx.approval.resolve(event.request.id, { outcome: "denied" }), true)
    assertEquals((await pending).outcome, "denied")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("una decisión workspace crea la regla, la audita y la aplica después", async () => {
  const store = new MemoryRuleStore()
  const audits: ApprovalAudit[] = []
  const ctx = await rulesContext({ store })
  ctx.events.on("approval.settled", (audit) => {
    audits.push(audit)
  })
  try {
    const inputDigest = await digestOf({ command: "ls" })
    const decision = ctx.approval.request({
      sessionId: "s",
      kind: "shell",
      tool: "run_command",
      summary: "Run ls",
      inputDigest,
    })
    assertEquals(
      ctx.approval.resolve("approval-1", { outcome: "allowed", scope: "workspace" }),
      true,
    )
    assertEquals((await decision).outcome, "allowed")

    const rules = [...store.rules.values()]
    assertEquals(rules.length, 1)
    assertEquals(rules[0].kind, "shell")
    assertEquals(rules[0].tool, "run_command")
    assertEquals(rules[0].inputDigest, inputDigest)
    assertEquals(rules[0].decision, "allow")
    assertEquals(audits.length, 1)
    assertEquals(audits[0].scope, "workspace")
    assertEquals(audits[0].ruleError, undefined)

    // La operación siguiente se resuelve por la regla, sin publicar una solicitud.
    const again = await ctx.approval.authorize({
      sessionId: "s",
      kind: "shell",
      tool: "run_command",
      input: { command: "ls" },
      summary: "Run ls",
    })
    assertEquals(again.outcome, "allowed")
    assertEquals(again.reason?.includes(rules[0].id), true)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("sin almacén, resolve rechaza workspace y la solicitud sigue pendiente", async () => {
  const ctx = await rulesContext()
  try {
    const decision = ctx.approval.request({
      sessionId: "s",
      kind: "shell",
      summary: "Run",
      inputDigest: DIGEST,
    })
    assertEquals(
      ctx.approval.resolve("approval-1", { outcome: "allowed", scope: "workspace" }),
      false,
    )
    assertEquals(ctx.approval.pending().map(({ id }) => id), ["approval-1"])
    // Se puede volver a decidir con `once`.
    assertEquals(ctx.approval.resolve("approval-1", { outcome: "denied" }), true)
    assertEquals((await decision).outcome, "denied")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("sin huella del input, workspace se rechaza", async () => {
  const ctx = await rulesContext({ store: new MemoryRuleStore() })
  try {
    const decision = ctx.approval.request({ sessionId: "s", kind: "shell", summary: "Run" })
    assertEquals(
      ctx.approval.resolve("approval-1", { outcome: "allowed", scope: "workspace" }),
      false,
    )
    assertEquals(ctx.approval.pending().length, 1)
    assertEquals(ctx.approval.resolve("approval-1", { outcome: "denied" }), true)
    await decision
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("si la regla no se puede guardar, un allow se convierte en deny", async () => {
  const store = new MemoryRuleStore()
  store.failAdd = true
  const audits: ApprovalAudit[] = []
  const ctx = await rulesContext({ store })
  ctx.events.on("approval.settled", (audit) => {
    audits.push(audit)
  })
  try {
    const decision = ctx.approval.request({
      sessionId: "s",
      kind: "shell",
      tool: "run_command",
      summary: "Run ls",
      inputDigest: await digestOf({ command: "ls" }),
    })
    assertEquals(
      ctx.approval.resolve("approval-1", { outcome: "allowed", scope: "workspace" }),
      true,
    )
    assertEquals((await decision).outcome, "denied")
    assertEquals(audits[0].scope, "once")
    assertEquals(audits[0].ruleError?.includes("could not be saved"), true)
    assertEquals(store.rules.size, 0)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("un almacén que no se puede leer no autoriza: se pregunta", async () => {
  const store = new MemoryRuleStore()
  store.failList = true
  const ctx = await rulesContext({ store })
  try {
    const requested = nextEvent(ctx, "approval.requested")
    const pending = ctx.approval.authorize({
      sessionId: "s",
      kind: "shell",
      tool: "run_command",
      input: { command: "ls" },
      summary: "Run ls",
    })
    const event = await requested
    assert(event.type === "approval.requested")
    assertEquals(ctx.approval.resolve(event.request.id, { outcome: "denied" }), true)
    assertEquals((await pending).outcome, "denied")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("revocar la regla vuelve a preguntar", async () => {
  const store = new MemoryRuleStore()
  const rule: ApprovalRule = await store.add({
    kind: "shell",
    tool: "run_command",
    inputDigest: await digestOf({ command: "ls" }),
    decision: "allow",
  })
  const ctx = await rulesContext({ store })
  try {
    const allowed = await ctx.approval.authorize({
      sessionId: "s",
      kind: "shell",
      tool: "run_command",
      input: { command: "ls" },
      summary: "Run ls",
    })
    assertEquals(allowed.outcome, "allowed")

    assertEquals(await store.revoke(rule.id), true)
    const requested = nextEvent(ctx, "approval.requested")
    const pending = ctx.approval.authorize({
      sessionId: "s",
      kind: "shell",
      tool: "run_command",
      input: { command: "ls" },
      summary: "Run ls",
    })
    const event = await requested
    assert(event.type === "approval.requested")
    assertEquals(ctx.approval.resolve(event.request.id, { outcome: "denied" }), true)
    assertEquals((await pending).outcome, "denied")
  } finally {
    await ctx.fiber.dispose()
  }
})
