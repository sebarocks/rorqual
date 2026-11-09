import { assert, assertEquals } from "@std/assert"
import { type Component, Context } from "@stroma/core"
import {
  agentComponent,
  approvalComponent,
  type ApprovalOptions,
  approvalRulesComponent,
  type ApprovalRuleStore,
  type ContainmentEnforcement,
  type ExecutionMode,
  httpComponent,
  type HttpOptions,
  type Llm,
  type SandboxBackend,
  UNSERIALIZABLE,
} from "../mod.ts"
import "../src/contracts.ts"
import {
  api,
  blockingLlm,
  createSession,
  echoLlm,
  installBase,
  installHttp,
  installInteractive,
  installStorage,
  jsonApi,
  MemoryRuleStore,
  MemorySessionFileSystem,
  nextEvent,
  TEST_TOKEN,
} from "./support/harness.ts"

async function setup(
  options: Partial<HttpOptions> = {},
  llm: Llm = echoLlm(),
): Promise<Context> {
  const ctx = Context.create()
  await installInteractive(ctx, new MemorySessionFileSystem(), llm)
  await installHttp(ctx, { authToken: TEST_TOKEN, allowAnonymous: false, ...options })
  return ctx
}

async function readError(response: Response): Promise<{ code: string; message: string }> {
  const body = await response.json() as { error: { code: string; message: string } }
  return body.error
}

async function readJson<T>(response: Response): Promise<T> {
  return await response.json() as T
}

Deno.test("HTTP exige credencial Bearer salvo en /health", async () => {
  const ctx = await setup()
  const fetch = (request: Request) => ctx.httpServer.fetch(request)

  assertEquals((await fetch(api("/health"))).status, 200)
  assertEquals((await fetch(api("/sessions"))).status, 401)
  assertEquals((await fetch(api("/sessions", {}, "wrong-token"))).status, 401)
  assertEquals((await fetch(api("/sessions", {}, TEST_TOKEN))).status, 200)

  await ctx.fiber.dispose()
})

Deno.test("POST /sessions crea y GET /sessions/:id sirve metadata, estado e historial", async () => {
  const ctx = await setup()
  const fetch = (request: Request) => ctx.httpServer.fetch(request)
  const created = await createSession(ctx)

  const listed = await readJson<{
    groups: Array<{ workspace: string | null; sessions: Array<Record<string, unknown>> }>
  }>(
    await fetch(api("/sessions", {}, TEST_TOKEN)),
  )
  // La sesión no declara workspace en esta composición: cae en el grupo «sin agrupar».
  assertEquals(listed.groups, [{
    workspace: null,
    sessions: [{
      id: created.id,
      createdAt: created.createdAt,
      status: "idle",
    }],
  }])

  const completed = nextEvent(ctx, "run.completed")
  const started = await fetch(
    jsonApi(`/sessions/${created.id}/messages`, "POST", { message: "hola" }, TEST_TOKEN),
  )
  assertEquals(started.status, 202)
  const { runId } = await readJson<{ runId: string }>(started)
  assertEquals(typeof runId, "string")
  await completed

  const detail = await readJson<
    {
      status: string
      mode: string
      lastSeq: number
      messages: Array<{ content: string }>
      approvals: readonly unknown[]
      approvalScopes: readonly string[]
    }
  >(
    await fetch(api(`/sessions/${created.id}`, {}, TEST_TOKEN)),
  )
  assertEquals(detail.status, "idle")
  // La vista (M6) trae el modo efectivo y las listas de decisión aunque la sesión no esté montada.
  assertEquals(detail.mode, "full")
  assertEquals(detail.approvals, [])
  assertEquals(detail.approvalScopes, [])
  assertEquals(detail.messages.map((message) => message.content), ["hola", "answer:hola"])
  // Marca de unión con el stream: la última secuencia publicada para esa sesión.
  assertEquals(detail.lastSeq, ctx.events.lastSeqFor(created.id))
  assertEquals(detail.lastSeq > 0, true)
  assertEquals((await fetch(api("/sessions/unknown", {}, TEST_TOKEN))).status, 404)

  await ctx.fiber.dispose()
})

Deno.test("GET /sessions/:id/entries y POST fork/clone exponen el árbol", async () => {
  const ctx = await setup()
  const fetch = (request: Request) => ctx.httpServer.fetch(request)
  const created = await createSession(ctx)
  const run = await ctx.runManager.start(created.id, "hola")
  await run.done

  const entriesResponse = await fetch(api(`/sessions/${created.id}/entries`, {}, TEST_TOKEN))
  assertEquals(entriesResponse.status, 200)
  const tree = await readJson<
    { entries: Array<{ id: string; parentId: string | null }>; leafId: string }
  >(entriesResponse)
  assertEquals(tree.entries.length, 2)
  assertEquals(tree.entries[0].parentId, null)
  assertEquals(tree.entries[1].parentId, tree.entries[0].id)
  assertEquals(tree.leafId, tree.entries[1].id)

  const clonedResponse = await fetch(
    api(`/sessions/${created.id}/clone`, { method: "POST" }, TEST_TOKEN),
  )
  assertEquals(clonedResponse.status, 201)
  const cloned = await readJson<{ id: string }>(clonedResponse)
  assertEquals(cloned.id === created.id, false)
  const clonedDetail = await readJson<{ messages: Array<{ content: string }> }>(
    await fetch(api(`/sessions/${cloned.id}`, {}, TEST_TOKEN)),
  )
  assertEquals(clonedDetail.messages.map((message) => message.content), [
    "hola",
    "answer:hola",
  ])

  const forkedResponse = await fetch(jsonApi(
    `/sessions/${created.id}/fork`,
    "POST",
    { entryId: tree.entries[0].id },
    TEST_TOKEN,
  ))
  assertEquals(forkedResponse.status, 201)
  const forked = await readJson<{ id: string }>(forkedResponse)
  const forkedDetail = await readJson<{ messages: Array<{ content: string }> }>(
    await fetch(api(`/sessions/${forked.id}`, {}, TEST_TOKEN)),
  )
  assertEquals(forkedDetail.messages.map((message) => message.content), ["hola"])

  assertEquals((await fetch(api("/sessions/unknown/entries", {}, TEST_TOKEN))).status, 404)
  const badEntry = await fetch(jsonApi(
    `/sessions/${created.id}/fork`,
    "POST",
    { entryId: "nope" },
    TEST_TOKEN,
  ))
  assertEquals(badEntry.status, 400)
  assertEquals((await readError(badEntry)).code, "invalid_input")

  await ctx.fiber.dispose()
})

Deno.test("los mensajes rechazan sesiones desconocidas y solapamientos, y cancel responde", async () => {
  let markStarted!: () => void
  const started = new Promise<void>((resolve) => markStarted = resolve)
  const ctx = await setup({}, blockingLlm(markStarted))
  const fetch = (request: Request) => ctx.httpServer.fetch(request)
  const created = await createSession(ctx)

  const missing = await fetch(
    jsonApi("/sessions/unknown/messages", "POST", { message: "x" }, TEST_TOKEN),
  )
  assertEquals(missing.status, 404)
  assertEquals((await readError(missing)).code, "not_found")

  const running = await fetch(
    jsonApi(`/sessions/${created.id}/messages`, "POST", { message: "hold" }, TEST_TOKEN),
  )
  assertEquals(running.status, 202)
  await started

  const overlap = await fetch(
    jsonApi(`/sessions/${created.id}/messages`, "POST", { message: "again" }, TEST_TOKEN),
  )
  assertEquals(overlap.status, 409)
  assertEquals((await readError(overlap)).code, "conflict")

  const cancelled = nextEvent(ctx, "run.cancelled")
  const cancel = await fetch(api(`/sessions/${created.id}/cancel`, { method: "POST" }, TEST_TOKEN))
  assertEquals(cancel.status, 200)
  assertEquals(await readJson<{ cancelled: boolean }>(cancel), { cancelled: true })
  await cancelled

  const unknownCancel = await fetch(api("/sessions/unknown/cancel", { method: "POST" }, TEST_TOKEN))
  assertEquals(unknownCancel.status, 404)

  await ctx.fiber.dispose()
})

Deno.test("POST /sessions/:id/reload rechaza desconocidas y sesiones sin perfil", async () => {
  const ctx = await setup()
  const fetch = (request: Request) => ctx.httpServer.fetch(request)
  const created = await createSession(ctx)

  const missing = await fetch(api("/sessions/unknown/reload", { method: "POST" }, TEST_TOKEN))
  assertEquals(missing.status, 404)
  assertEquals((await readError(missing)).code, "not_found")

  // La sesión de esta composición no declara perfil: no hay generación que recargar. El conflicto
  // de una sesión en ejecución se cubre en la prueba del store, que sí puede montar un perfil.
  const noProfile = await fetch(
    api(`/sessions/${created.id}/reload`, { method: "POST" }, TEST_TOKEN),
  )
  assertEquals(noProfile.status, 400)
  const error = await readError(noProfile)
  assertEquals(error.code, "invalid_input")
  assert(error.message.includes("no profile"))

  await ctx.fiber.dispose()
})

Deno.test("DELETE /sessions/:id borra el transcript y respeta el lock de ejecución", async () => {
  const ctx = await setup()
  const fetch = (request: Request) => ctx.httpServer.fetch(request)
  const created = await createSession(ctx)

  const deleted = await fetch(api(`/sessions/${created.id}`, { method: "DELETE" }, TEST_TOKEN))
  assertEquals(deleted.status, 204)
  assertEquals(ctx.sessionStore.list(), [])
  assertEquals(
    (await fetch(api(`/sessions/${created.id}`, { method: "DELETE" }, TEST_TOKEN))).status,
    404,
  )

  await ctx.fiber.dispose()

  let markStarted!: () => void
  const started = new Promise<void>((resolve) => markStarted = resolve)
  const locked = await setup({}, blockingLlm(markStarted))
  const held = await createSession(locked)
  const run = await locked.httpServer.fetch(
    jsonApi(`/sessions/${held.id}/messages`, "POST", { message: "hold" }, TEST_TOKEN),
  )
  assertEquals(run.status, 202)
  await started
  const conflict = await locked.httpServer.fetch(
    api(`/sessions/${held.id}`, { method: "DELETE" }, TEST_TOKEN),
  )
  assertEquals(conflict.status, 409)
  assertEquals((await readError(conflict)).code, "conflict")
  const cancelled = nextEvent(locked, "run.cancelled")
  locked.runManager.cancel(held.id)
  await cancelled

  await locked.fiber.dispose()
})

Deno.test("los límites y errores HTTP son estables", async () => {
  const ctx = await setup({ maxBodyBytes: 32 })
  const fetch = (request: Request) => ctx.httpServer.fetch(request)
  const created = await createSession(ctx)

  const tooLarge = await fetch(
    jsonApi(`/sessions/${created.id}/messages`, "POST", { message: "x".repeat(200) }, TEST_TOKEN),
  )
  assertEquals(tooLarge.status, 413)
  assertEquals((await readError(tooLarge)).code, "payload_too_large")

  const badJson = await fetch(api(`/sessions/${created.id}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{",
  }, TEST_TOKEN))
  assertEquals(badJson.status, 400)
  assertEquals((await readError(badJson)).code, "invalid_input")

  const badShape = await fetch(
    jsonApi(`/sessions/${created.id}/messages`, "POST", { message: "  " }, TEST_TOKEN),
  )
  assertEquals(badShape.status, 400)

  const noRoute = await fetch(api("/nope", {}, TEST_TOKEN))
  assertEquals(noRoute.status, 404)
  assertEquals((await readError(noRoute)).code, "not_found")

  await ctx.fiber.dispose()
})

Deno.test("el rate limit básico responde 429 con Retry-After y no afecta a /health", async () => {
  const ctx = await setup({ rateLimit: { windowMs: 60_000, max: 2 } })
  const fetch = (request: Request) => ctx.httpServer.fetch(request)

  assertEquals((await fetch(api("/sessions", {}, TEST_TOKEN))).status, 200)
  assertEquals((await fetch(api("/sessions", {}, TEST_TOKEN))).status, 200)
  const limited = await fetch(api("/sessions", {}, TEST_TOKEN))
  assertEquals(limited.status, 429)
  assertEquals((await readError(limited)).code, "rate_limited")
  assertEquals(limited.headers.get("retry-after") !== null, true)

  for (let index = 0; index < 5; index++) {
    assertEquals((await fetch(api("/health"))).status, 200)
  }

  await ctx.fiber.dispose()
})

/** LLM que pide una tool en el primer turno y responde en el segundo. */
function toolCallLlm(name: string): Llm {
  let calls = 0
  return {
    complete() {
      calls += 1
      return Promise.resolve(
        calls === 1
          ? { content: "", toolCalls: [{ id: "call-1", name, input: {} }] }
          : { content: "done" },
      )
    },
  }
}

/**
 * Harness con una tool que exige autorización.
 *
 * La tool se registra en el árbol raíz y viaja al registro de la sesión, que es el camino que
 * recorre una tool de una capacidad; `approval: false` monta una composición sin la capacidad.
 */
async function approvalSetup(
  options: {
    readonly approval?: ApprovalOptions | false
    /** Almacén de reglas montado en el árbol raíz y en las sesiones (M4b). */
    readonly rules?: ApprovalRuleStore
    /** Modo por defecto del store y backend de contención (M3). */
    readonly mode?: ExecutionMode
    readonly containment?: SandboxBackend
  } = {},
): Promise<{ ctx: Context; executions: () => number }> {
  let executed = 0
  const ctx = Context.create()
  await installBase(ctx, toolCallLlm("run_command"))
  ctx.tools.register({
    name: "run_command",
    description: "Fake guarded tool",
    approval: () => ({ kind: "shell", summary: "Run a fake command" }),
    execute: () => {
      executed += 1
      return "ran"
    },
  })
  const composition = options.approval === false ? [agentComponent()] : [
    approvalComponent({ createId: () => "approval-1", ...options.approval }),
    agentComponent(),
  ]
  await installStorage(ctx, new MemorySessionFileSystem(), {
    composition,
    ...(options.rules === undefined ? {} : { approvalRules: options.rules }),
    ...(options.mode === undefined ? {} : { mode: options.mode }),
    ...(options.containment === undefined ? {} : { containment: options.containment }),
  })
  if (options.rules !== undefined) {
    await ctx.use(approvalRulesComponent({ store: options.rules })).await()
  }
  await installHttp(ctx, { authToken: TEST_TOKEN, allowAnonymous: false })
  return { ctx, executions: () => executed }
}

Deno.test("la ruta de approval resuelve el ciclo completo de una ejecución", async () => {
  const { ctx, executions } = await approvalSetup()
  const fetch = (request: Request) => ctx.httpServer.fetch(request)
  const created = await createSession(ctx)

  const started = await fetch(
    jsonApi(`/sessions/${created.id}/messages`, "POST", { message: "run it" }, TEST_TOKEN),
  )
  assertEquals(started.status, 202)
  await started.body?.cancel()

  // El cliente ve la solicitud y la contesta por la ruta, como haría el cliente web.
  const requested = await nextEvent(ctx, "approval.requested")
  assertEquals(
    requested.type === "approval.requested" && requested.request.kind,
    "shell",
  )
  const completed = nextEvent(ctx, "run.completed")
  const decision = await fetch(
    jsonApi(
      `/sessions/${created.id}/approvals/approval-1`,
      "POST",
      { outcome: "allowed", reason: "ok" },
      TEST_TOKEN,
    ),
  )
  assertEquals(decision.status, 200)
  assertEquals(await readJson(decision), {
    resolved: true,
    approvalId: "approval-1",
    outcome: "allowed",
  })
  await completed

  assertEquals(executions(), 1)
  const detail = await readJson<{ messages: Array<{ role: string; content: string }> }>(
    await fetch(api(`/sessions/${created.id}`, {}, TEST_TOKEN)),
  )
  assertEquals(
    detail.messages.filter((message) => message.role === "tool").map((message) => message.content),
    ["ran"],
  )

  // La solicitud es de un solo uso: repetir la respuesta ya no resuelve nada.
  const again = await fetch(
    jsonApi(
      `/sessions/${created.id}/approvals/approval-1`,
      "POST",
      { outcome: "denied" },
      TEST_TOKEN,
    ),
  )
  assertEquals(again.status, 404)
  assertEquals((await readError(again)).code, "not_found")

  await ctx.fiber.dispose()
})

Deno.test("el detalle expone lo que espera decisión y deja de exponerlo al resolverse", async () => {
  const { ctx } = await approvalSetup()
  const fetch = (request: Request) => ctx.httpServer.fetch(request)
  const created = await createSession(ctx)

  const started = await fetch(
    jsonApi(`/sessions/${created.id}/messages`, "POST", { message: "run it" }, TEST_TOKEN),
  )
  assertEquals(started.status, 202)
  await started.body?.cancel()
  await nextEvent(ctx, "approval.requested")

  // Un cliente que llega tarde —o que recarga la página— ve la solicitud por el detalle: el stream
  // reanudado desde `lastSeq` ya no reproduce el evento que la anunció.
  const pending = await readJson<
    { approvals: Array<{ id: string; kind: string; tool: string; sessionId: string }> }
  >(await fetch(api(`/sessions/${created.id}`, {}, TEST_TOKEN)))
  assertEquals(pending.approvals.map((request) => request.id), ["approval-1"])
  assertEquals(pending.approvals[0]?.kind, "shell")
  assertEquals(pending.approvals[0]?.tool, "run_command")
  assertEquals(pending.approvals[0]?.sessionId, created.id)

  const completed = nextEvent(ctx, "run.completed")
  const decision = await fetch(
    jsonApi(
      `/sessions/${created.id}/approvals/approval-1`,
      "POST",
      { outcome: "allowed" },
      TEST_TOKEN,
    ),
  )
  assertEquals(decision.status, 200)
  await completed

  const settled = await readJson<{ approvals: unknown[] }>(
    await fetch(api(`/sessions/${created.id}`, {}, TEST_TOKEN)),
  )
  assertEquals(settled.approvals, [])

  await ctx.fiber.dispose()
})

Deno.test("el detalle expone los ámbitos de decisión según el almacén", async () => {
  const plain = await approvalSetup()
  try {
    const created = await createSession(plain.ctx)
    const detail = await readJson<{ approvalScopes: string[] }>(
      await plain.ctx.httpServer.fetch(api(`/sessions/${created.id}`, {}, TEST_TOKEN)),
    )
    assertEquals(detail.approvalScopes, ["once"])
  } finally {
    await plain.ctx.fiber.dispose()
  }

  const withRules = await approvalSetup({ rules: new MemoryRuleStore() })
  try {
    const created = await createSession(withRules.ctx)
    const detail = await readJson<{ approvalScopes: string[] }>(
      await withRules.ctx.httpServer.fetch(api(`/sessions/${created.id}`, {}, TEST_TOKEN)),
    )
    assertEquals(detail.approvalScopes, ["once", "workspace"])
  } finally {
    await withRules.ctx.fiber.dispose()
  }
})

Deno.test("una decisión workspace crea una regla y las rutas la listan y revocan", async () => {
  const rules = new MemoryRuleStore()
  const { ctx } = await approvalSetup({ rules })
  const fetch = (request: Request) => ctx.httpServer.fetch(request)
  const created = await createSession(ctx)

  const started = await fetch(
    jsonApi(`/sessions/${created.id}/messages`, "POST", { message: "run it" }, TEST_TOKEN),
  )
  assertEquals(started.status, 202)
  await started.body?.cancel()
  await nextEvent(ctx, "approval.requested")
  const completed = nextEvent(ctx, "run.completed")
  const decision = await fetch(
    jsonApi(
      `/sessions/${created.id}/approvals/approval-1`,
      "POST",
      { outcome: "allowed", scope: "workspace" },
      TEST_TOKEN,
    ),
  )
  assertEquals(decision.status, 200)
  await completed

  const listed = await readJson<{
    rules: Array<{ id: string; kind: string; tool?: string; decision: string }>
  }>(await fetch(api("/approval-rules", {}, TEST_TOKEN)))
  assertEquals(listed.rules.length, 1)
  assertEquals(listed.rules[0].kind, "shell")
  assertEquals(listed.rules[0].tool, "run_command")
  assertEquals(listed.rules[0].decision, "allow")

  const revoked = await fetch(
    api(`/approval-rules/${listed.rules[0].id}`, { method: "DELETE" }, TEST_TOKEN),
  )
  assertEquals(revoked.status, 200)
  assertEquals(await readJson(revoked), { revoked: true, ruleId: listed.rules[0].id })
  const empty = await readJson<{ rules: unknown[] }>(
    await fetch(api("/approval-rules", {}, TEST_TOKEN)),
  )
  assertEquals(empty.rules, [])
  // Revocar de nuevo ya no encuentra la regla.
  const again = await fetch(
    api(`/approval-rules/${listed.rules[0].id}`, { method: "DELETE" }, TEST_TOKEN),
  )
  assertEquals(again.status, 404)
  await ctx.fiber.dispose()
})

Deno.test("una decisión workspace sin almacén responde invalid_input y no resuelve", async () => {
  const { ctx } = await approvalSetup()
  const fetch = (request: Request) => ctx.httpServer.fetch(request)
  const created = await createSession(ctx)

  const started = await fetch(
    jsonApi(`/sessions/${created.id}/messages`, "POST", { message: "run it" }, TEST_TOKEN),
  )
  assertEquals(started.status, 202)
  await started.body?.cancel()
  await nextEvent(ctx, "approval.requested")

  const invalid = await fetch(
    jsonApi(
      `/sessions/${created.id}/approvals/approval-1`,
      "POST",
      { outcome: "allowed", scope: "workspace" },
      TEST_TOKEN,
    ),
  )
  assertEquals(invalid.status, 400)
  assertEquals((await readError(invalid)).code, "invalid_input")

  // La solicitud sigue pendiente: se puede volver a decidir con `once`.
  const pending = await readJson<{ approvals: Array<{ id: string }> }>(
    await fetch(api(`/sessions/${created.id}`, {}, TEST_TOKEN)),
  )
  assertEquals(pending.approvals.map((request) => request.id), ["approval-1"])
  const completed = nextEvent(ctx, "run.completed")
  const decision = await fetch(
    jsonApi(
      `/sessions/${created.id}/approvals/approval-1`,
      "POST",
      { outcome: "allowed" },
      TEST_TOKEN,
    ),
  )
  assertEquals(decision.status, 200)
  await completed

  // Sin almacén, las rutas de reglas no se registran.
  assertEquals((await fetch(api("/approval-rules", {}, TEST_TOKEN))).status, 404)
  await ctx.fiber.dispose()
})

Deno.test("el alta de sesión acepta un modo y el detalle reporta contención", async () => {
  const grants: Partial<Record<ExecutionMode, ContainmentEnforcement>> = {
    full: "full",
    "workspace-write": "partial",
  }
  const { ctx } = await approvalSetup({
    mode: "full",
    containment: { name: "fake", enforcement: (mode) => grants[mode] },
  })
  const fetch = (request: Request) => ctx.httpServer.fetch(request)
  const created = await fetch(
    jsonApi("/sessions", "POST", { mode: "workspace-write" }, TEST_TOKEN),
  )
  assertEquals(created.status, 201)
  const session = await readJson<{ id: string; containment: unknown }>(created)
  assertEquals(session.containment, {
    mode: "workspace-write",
    enforcement: "partial",
    backend: "fake",
  })

  const detail = await readJson<{ containment: unknown }>(
    await fetch(api(`/sessions/${session.id}`, {}, TEST_TOKEN)),
  )
  assertEquals(detail.containment, session.containment)
  await ctx.fiber.dispose()
})

Deno.test("un modo no disponible responde not_implemented y uno inválido invalid_input", async () => {
  const { ctx } = await approvalSetup()
  const fetch = (request: Request) => ctx.httpServer.fetch(request)

  const unavailable = await fetch(
    jsonApi("/sessions", "POST", { mode: "read-only" }, TEST_TOKEN),
  )
  assertEquals(unavailable.status, 501)
  assertEquals((await readError(unavailable)).code, "not_implemented")

  const invalid = await fetch(jsonApi("/sessions", "POST", { mode: "sandbox" }, TEST_TOKEN))
  assertEquals(invalid.status, 400)
  assertEquals((await readError(invalid)).code, "invalid_input")

  // Sin cuerpo, el default del store: full/none.
  const plain = await fetch(api("/sessions", { method: "POST" }, TEST_TOKEN))
  assertEquals(plain.status, 201)
  const body = await readJson<{ containment: unknown }>(plain)
  assertEquals(body.containment, { mode: "full", enforcement: "none", backend: "none" })
  await ctx.fiber.dispose()
})

Deno.test("una solicitud pendiente no se resuelve desde otra sesión", async () => {
  const { ctx } = await approvalSetup()
  const fetch = (request: Request) => ctx.httpServer.fetch(request)
  const first = await createSession(ctx)
  const second = await createSession(ctx)

  const started = await fetch(
    jsonApi(`/sessions/${first.id}/messages`, "POST", { message: "run it" }, TEST_TOKEN),
  )
  assertEquals(started.status, 202)
  await started.body?.cancel()
  await nextEvent(ctx, "approval.requested")

  const foreign = await fetch(
    jsonApi(
      `/sessions/${second.id}/approvals/approval-1`,
      "POST",
      { outcome: "allowed" },
      TEST_TOKEN,
    ),
  )
  assertEquals(foreign.status, 404)
  assertEquals((await readError(foreign)).code, "not_found")

  // La solicitud de la primera sigue pendiente: su servicio es el único que puede resolverla.
  const stillPending = await readJson<{ approvals: unknown[] }>(
    await fetch(api(`/sessions/${first.id}`, {}, TEST_TOKEN)),
  )
  assertEquals(stillPending.approvals.length, 1)

  const completed = nextEvent(ctx, "run.completed")
  const decision = await fetch(
    jsonApi(
      `/sessions/${first.id}/approvals/approval-1`,
      "POST",
      { outcome: "allowed" },
      TEST_TOKEN,
    ),
  )
  assertEquals(decision.status, 200)
  await completed

  await ctx.fiber.dispose()
})

Deno.test("la ruta de approval rechaza cuerpos y solicitudes que no existen", async () => {
  const { ctx } = await approvalSetup()
  const fetch = (request: Request) => ctx.httpServer.fetch(request)
  const created = await createSession(ctx)

  const missingOutcome = await fetch(
    jsonApi(`/sessions/${created.id}/approvals/a1`, "POST", {}, TEST_TOKEN),
  )
  assertEquals(missingOutcome.status, 400)
  assertEquals((await readError(missingOutcome)).code, "invalid_input")

  const badOutcome = await fetch(
    jsonApi(`/sessions/${created.id}/approvals/a1`, "POST", { outcome: "maybe" }, TEST_TOKEN),
  )
  assertEquals(badOutcome.status, 400)

  const badReason = await fetch(
    jsonApi(
      `/sessions/${created.id}/approvals/a1`,
      "POST",
      { outcome: "denied", reason: 7 },
      TEST_TOKEN,
    ),
  )
  assertEquals(badReason.status, 400)

  const unknownSession = await fetch(
    jsonApi("/sessions/unknown/approvals/a1", "POST", { outcome: "allowed" }, TEST_TOKEN),
  )
  assertEquals(unknownSession.status, 404)
  assertEquals((await readError(unknownSession)).code, "not_found")

  // Sesión real, solicitud que no existe: la decisión no se guarda para más tarde.
  const unknownApproval = await fetch(
    jsonApi(`/sessions/${created.id}/approvals/a1`, "POST", { outcome: "allowed" }, TEST_TOKEN),
  )
  assertEquals(unknownApproval.status, 404)
  assertEquals((await readError(unknownApproval)).code, "not_found")

  await ctx.fiber.dispose()
})

Deno.test("una sesión sin approval montado no puede resolver nada", async () => {
  const { ctx } = await approvalSetup({ approval: false })
  const created = await createSession(ctx)
  const response = await ctx.httpServer.fetch(
    jsonApi(`/sessions/${created.id}/approvals/a1`, "POST", { outcome: "allowed" }, TEST_TOKEN),
  )
  assertEquals(response.status, 404)
  assertEquals((await readError(response)).code, "not_found")
  await ctx.fiber.dispose()
})

Deno.test("el detalle sanea un details que no se puede serializar", async () => {
  const circular: Record<string, unknown> = { command: "ls" }
  circular.self = circular
  // Una composición que publica `approval` sin pasar por la capacidad: el detalle no puede confiar
  // en que la solicitud venga saneada del origen, porque el servicio es un punto de extensión.
  const foreignApproval: Component = {
    inject: [],
    provide: ["approval"],
    apply: async function* (ctx, config) {
      const sessionId = (config as { id: string }).id
      yield ctx.provide("approval", {
        request: () => new Promise<never>(() => {}),
        resolve: () => false,
        pending: () => [{
          id: "foreign-1",
          sessionId,
          kind: "shell",
          summary: "Run",
          details: circular,
        }],
        scopes: () => ["once"],
      })
    },
  }
  const ctx = Context.create()
  await installBase(ctx, echoLlm())
  await installStorage(ctx, new MemorySessionFileSystem(), {
    composition: [foreignApproval, agentComponent()],
  })
  await installHttp(ctx, { authToken: TEST_TOKEN, allowAnonymous: false })
  const created = await createSession(ctx)

  const response = await ctx.httpServer.fetch(api(`/sessions/${created.id}`, {}, TEST_TOKEN))
  assertEquals(response.status, 200)
  const detail = await readJson<{ approvals: Array<{ details?: unknown }> }>(response)
  // Un `details` que no serializa no puede convertir el detalle de la sesión en un 500: se omite el
  // campo, y la solicitud sigue siendo decidible por su clase y su resumen.
  assertEquals(detail.approvals[0]?.details, UNSERIALIZABLE)
  await ctx.fiber.dispose()
})

Deno.test("el transporte HTTP no inyecta el LLM ni conoce credenciales del proveedor", () => {
  const component = httpComponent({ serve: null, allowAnonymous: true })
  // El transporte consume la vista (M6) y no el bus ni el árbol de la sesión; la ausencia de `llm`
  // es la garantía que importa.
  assertEquals(component.inject, ["sessionStore", "sessionRuns", "runManager"])
  assertEquals(component.inject?.includes("llm"), false)
  assertEquals(component.inject?.includes("events"), false)
})

Deno.test("el forcejeo de credencial también está limitado", async () => {
  const ctx = await setup({ rateLimit: { windowMs: 60_000, max: 2 } })
  const fetch = (request: Request) => ctx.httpServer.fetch(request)

  assertEquals((await fetch(api("/sessions", {}, "wrong"))).status, 401)
  assertEquals((await fetch(api("/sessions", {}, "wrong"))).status, 401)
  const limited = await fetch(api("/sessions", {}, "wrong"))
  assertEquals(limited.status, 429)
  assertEquals((await readError(limited)).code, "rate_limited")
  // Rotar tokens no esquiva la cubeta compartida de intentos fallidos.
  assertEquals((await fetch(api("/sessions", {}, "another"))).status, 429)
  // La credencial buena sigue pasando mientras el forcejeo está limitado.
  assertEquals((await fetch(api("/sessions", {}, TEST_TOKEN))).status, 200)

  await ctx.fiber.dispose()
})

Deno.test("un parámetro mal codificado responde 400 y no 500", async () => {
  const ctx = await setup()
  const response = await ctx.httpServer.fetch(api("/sessions/%", {}, TEST_TOKEN))
  assertEquals(response.status, 400)
  assertEquals((await readError(response)).code, "invalid_input")
  await ctx.fiber.dispose()
})

Deno.test("un cuerpo que no termina vence con 408", async () => {
  const ctx = await setup({ bodyTimeoutMs: 30 })
  const fetch = (request: Request) => ctx.httpServer.fetch(request)
  const created = await createSession(ctx)
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      // Un primer trozo válido y nunca el cierre: simula un cliente que se queda a medias.
      controller.enqueue(new TextEncoder().encode("{"))
    },
  })
  const response = await fetch(
    new Request(`http://harness.test/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${TEST_TOKEN}`, "content-type": "application/json" },
      body,
      // Un cuerpo que es un stream exige `duplex` en Node; el estándar lo admite y Deno lo ignora.
      duplex: "half",
    } as RequestInit),
  )
  assertEquals(response.status, 408)
  assertEquals((await readError(response)).code, "request_timeout")
  await ctx.fiber.dispose()
})

Deno.test("el bind inyectable informa la dirección y el teardown lo cierra", async () => {
  let shutdowns = 0
  const ctx = Context.create()
  await installInteractive(ctx, new MemorySessionFileSystem(), echoLlm())
  await installHttp(ctx, {
    authToken: TEST_TOKEN,
    allowAnonymous: false,
    serve: (options) => {
      options.onListen?.({ hostname: options.hostname, port: options.port })
      return {
        shutdown: () => {
          shutdowns += 1
          return Promise.resolve()
        },
      }
    },
  })

  assertEquals(ctx.httpServer.address(), { hostname: "127.0.0.1", port: 8787 })
  await ctx.fiber.dispose()
  assertEquals(shutdowns, 1)
})

Deno.test("sin allowlist no hay CORS; con allowlist el preflight responde", async () => {
  const sameOrigin = await setup()
  const noCors = await sameOrigin.httpServer.fetch(api("/sessions", {}, TEST_TOKEN))
  assertEquals(noCors.headers.get("access-control-allow-origin"), null)
  assertEquals(
    (await sameOrigin.httpServer.fetch(api("/sessions", { method: "OPTIONS" }, TEST_TOKEN))).status,
    404,
  )
  await sameOrigin.fiber.dispose()

  const ctx = await setup({ allowedOrigins: ["http://app.test"] })
  const fetch = (request: Request) => ctx.httpServer.fetch(request)
  const allowed = await fetch(
    api("/sessions", { headers: { origin: "http://app.test" } }, TEST_TOKEN),
  )
  assertEquals(allowed.headers.get("access-control-allow-origin"), "http://app.test")
  const rejected = await fetch(
    api("/sessions", { headers: { origin: "http://evil.test" } }, TEST_TOKEN),
  )
  assertEquals(rejected.headers.get("access-control-allow-origin"), null)

  // El preflight no lleva credencial y responde por la ruta registrada.
  const preflight = await fetch(api("/sessions", {
    method: "OPTIONS",
    headers: {
      origin: "http://app.test",
      "access-control-request-method": "POST",
      "access-control-request-headers": "authorization, content-type, last-event-id",
    },
  }))
  assertEquals(preflight.status, 204)
  assertEquals(
    preflight.headers.get("access-control-allow-methods")?.includes("POST"),
    true,
  )
  const allowedHeaders = preflight.headers.get("access-control-allow-headers")?.toLowerCase() ?? ""
  assertEquals(allowedHeaders.includes("authorization"), true)
  // La reanudación del stream manda `last-event-id`; sin permitirla, el navegador rechazaba el
  // preflight de la reconexión (D80).
  assertEquals(allowedHeaders.includes("last-event-id"), true)

  await ctx.fiber.dispose()
})
