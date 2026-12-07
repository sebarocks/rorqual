/**
 * Pruebas de la entrega 6.2: la capacidad `approval` y su seam en la ejecución de tools.
 *
 * Las tools son falsas y cuentan ejecuciones, así que «no se ejecutó» es una aserción directa y no
 * una inferencia. Los plazos son reales pero cortos, y los ids se inyectan para que las aserciones
 * sean deterministas. Los transportes (HTTP, CLI, web) se prueban en sus propios archivos.
 */
import { assert, assertEquals, assertThrows } from "@std/assert"
import { type Component, Context } from "../src/contracts.ts"
import {
  agentComponent,
  approvalComponent,
  type ApprovalPolicy,
  type ApprovalRuleStore,
  type ApprovalService,
  eventsComponent,
  HarnessError,
  type HarnessEvent,
  type Llm,
  MAX_TIMEOUT_MS,
  type SessionConfig,
  type ToolApproval,
  type ToolDefinition,
  UNSERIALIZABLE,
  veto,
} from "../mod.ts"
import { approvalInputDigest } from "../src/capabilities/approval-audit.ts"
import "../src/contracts.ts"
import {
  echoLlm,
  installBase,
  installStorage,
  MemoryRuleStore,
  MemorySessionFileSystem,
  nextEvent,
  withTimeout,
} from "./support/harness.ts"

/** Tool falsa que declara la autorización que requiere y cuenta sus ejecuciones. */
function guardedTool(options: {
  readonly name?: string
  readonly kind?: string
  readonly requires?: boolean
  /** Detalle declarado; por defecto uno serializable. */
  readonly details?: unknown
  /** Artefacto al que se ata la aprobación, para probar P2/I9. */
  readonly artifact?: {
    readonly id: string
    readonly hash: string
    readonly scope: "session" | "profile"
  }
} = {}): { readonly definition: ToolDefinition; readonly executions: () => number } {
  let executions = 0
  const name = options.name ?? "run_command"
  return {
    executions: () => executions,
    definition: {
      name,
      description: "Fake guarded tool",
      ...(options.requires === false ? {} : {
        approval: () => ({
          kind: options.kind ?? "shell",
          summary: `Run ${name}`,
          details: options.details ?? { argument: "input" },
          ...(options.artifact === undefined ? {} : { artifact: options.artifact }),
        }),
      }),
      execute() {
        executions += 1
        return "ran"
      },
    },
  }
}

/** Componente de sesión que registra tools en el registro de la sesión (patrón de 6.3/6.4). */
function sessionTools(...definitions: readonly ToolDefinition[]): Component {
  return {
    inject: ["tools"],
    provide: [],
    apply: async function* (ctx) {
      for (const definition of definitions) yield ctx.tools.register(definition)
    },
  }
}

/** Componente de sesión que anota `<sesión propia>:<sesión despachada>` al ver el hook. */
function sessionObserver(sink: string[]): Component {
  return {
    inject: ["events"],
    provide: [],
    apply: async function* (ctx, config) {
      const own = (config as SessionConfig).id
      yield ctx.events.on("tools.pre_execute", (decision) => {
        sink.push(`${own}:${decision.request.sessionId}`)
      })
    },
  }
}

/** LLM que pide una tool en el primer turno y responde en el segundo. */
function toolCallLlm(name: string, input: unknown = {}): Llm {
  let calls = 0
  return {
    complete() {
      calls += 1
      return Promise.resolve(
        calls === 1
          ? { content: "", toolCalls: [{ id: "call-1", name, input }] }
          : { content: "done" },
      )
    },
  }
}

interface SetupOptions {
  readonly llm?: Llm
  readonly composition: readonly Component[]
  /** Tools registradas en el árbol raíz, para comprobar que su política sobrevive a la copia. */
  readonly tools?: readonly ToolDefinition[]
  readonly sessionId: string
  /** Generador de ids del store; por defecto devuelve siempre `sessionId`. */
  readonly createId?: () => string
  /** Filesystem que el test conserva para inspeccionar el `.jsonl` escrito. */
  readonly fileSystem?: MemorySessionFileSystem
  /** Almacén de reglas persistentes que la sesión publica en su árbol (M4b). */
  readonly approvalRules?: ApprovalRuleStore
}

async function setup(options: SetupOptions): Promise<Context> {
  const ctx = Context.create()
  await installBase(ctx, options.llm ?? toolCallLlm("run_command"))
  for (const tool of options.tools ?? []) ctx.tools.register(tool)
  await installStorage(ctx, options.fileSystem ?? new MemorySessionFileSystem(), {
    composition: options.composition,
    createId: options.createId ?? (() => options.sessionId),
    ...(options.approvalRules === undefined ? {} : { approvalRules: options.approvalRules }),
  })
  return ctx
}

/** Espera al primer evento de un tipo, con plazo para que un fallo no cuelgue la prueba. */
async function waitFor<T extends HarnessEvent["type"]>(
  ctx: Context,
  type: T,
): Promise<Extract<HarnessEvent, { type: T }>> {
  return await withTimeout(
    new Promise<Extract<HarnessEvent, { type: T }>>((resolve) => {
      const unsubscribe = ctx.events.subscribe((event) => {
        if (event.type !== type) return
        unsubscribe()
        resolve(event as Extract<HarnessEvent, { type: T }>)
      })
    }),
  )
}

/** El servicio de approval de una sesión abierta; falla la prueba si la composición no lo monta. */
async function approvalOf(ctx: Context, sessionId: string): Promise<ApprovalService> {
  const managed = await ctx.sessionStore.open(sessionId)
  const approval = managed?.service("approval")
  assert(approval !== undefined, "la sesión no publica 'approval'")
  return approval
}

/** Cuerpo del primer mensaje `tool` del transcript de una sesión abierta. */
function toolResult(session: {
  session: { messages(): readonly { role: string; content: string }[] }
}): string {
  const message = session.session.messages().find((entry) => entry.role === "tool")
  assert(message !== undefined, "el run no dejó resultado de tool")
  return message.content
}

/** Registros del `.jsonl` de una sesión; falla si el store no escribió nada. */
function sessionRecords(
  fileSystem: MemorySessionFileSystem,
  sessionId: string,
): readonly Record<string, unknown>[] {
  const content = fileSystem.text(`sessions/${sessionId}.jsonl`)
  assert(content !== undefined, "el store no escribió el .jsonl")
  return content.trimEnd().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>)
}

/** El objeto `approval` del primer registro de auditoría de aprobación, o falla la prueba. */
function approvalAudit(
  fileSystem: MemorySessionFileSystem,
  sessionId: string,
): Record<string, unknown> {
  const record = sessionRecords(fileSystem, sessionId).find((entry) => entry.type === "approval")
  assert(record !== undefined, "el .jsonl no contiene un registro de aprobación")
  assert(typeof record.approval === "object" && record.approval !== null)
  return record.approval as Record<string, unknown>
}

Deno.test("una tool que declara approval no se ejecuta si nadie la autoriza", async () => {
  const guard = guardedTool()
  const ctx = await setup({
    composition: [sessionTools(guard.definition), agentComponent()],
    sessionId: "no-approval",
  })
  const session = await ctx.sessionStore.create()
  const run = await ctx.runManager.start(session.id, "run it")
  assertEquals(await run.done, { status: "completed", answer: "done" })

  // Falla cerrado: la tool no corrió y el motivo viaja al modelo como resultado de tool.
  assertEquals(guard.executions(), 0)
  const content = toolResult(session)
  assertEquals(content.includes("was not authorized"), true)
  assertEquals(content.includes("no authorization decision was taken"), true)
  await ctx.fiber.dispose()
})

Deno.test("la política allow autoriza sin publicar ninguna solicitud", async () => {
  const guard = guardedTool()
  const events: string[] = []
  const ctx = await setup({
    composition: [
      approvalComponent({ policy: () => "allow" }),
      sessionTools(guard.definition),
      agentComponent(),
    ],
    sessionId: "policy-allow",
  })
  ctx.events.subscribe((event) => events.push(event.type))
  const session = await ctx.sessionStore.create()
  const run = await ctx.runManager.start(session.id, "run it")
  assertEquals(await run.done, { status: "completed", answer: "done" })

  assertEquals(guard.executions(), 1)
  assertEquals(events.includes("approval.requested"), false)
  await ctx.fiber.dispose()
})

Deno.test("la política deny niega con motivo y no abre plazo", async () => {
  const guard = guardedTool()
  const ctx = await setup({
    composition: [
      approvalComponent({ policy: () => "deny" }),
      sessionTools(guard.definition),
      agentComponent(),
    ],
    sessionId: "policy-deny",
  })
  const events: string[] = []
  ctx.events.subscribe((event) => events.push(event.type))
  const session = await ctx.sessionStore.create()
  const run = await ctx.runManager.start(session.id, "run it")
  assertEquals(await run.done, { status: "completed", answer: "done" })

  assertEquals(guard.executions(), 0)
  assertEquals(toolResult(session).includes("denied: policy denies shell"), true)
  assertEquals(events.includes("approval.requested"), false)
  await ctx.fiber.dispose()
})

Deno.test("una decisión allowed resuelve la solicitud y ejecuta la tool", async () => {
  const guard = guardedTool()
  const ctx = await setup({
    composition: [
      approvalComponent({ createId: () => "approval-1" }),
      sessionTools(guard.definition),
      agentComponent(),
    ],
    sessionId: "asked",
  })
  const seen: HarnessEvent[] = []
  ctx.events.subscribe((event) => seen.push(event))

  const session = await ctx.sessionStore.create()
  // El cliente resuelve cuando ve la solicitud, como haría un transporte.
  const resolving = (async () => {
    const requested = await waitFor(ctx, "approval.requested")
    const approval = await approvalOf(ctx, requested.sessionId)
    assertEquals(approval.pending().map((request) => request.id), ["approval-1"])
    assertEquals(approval.resolve("approval-1", { outcome: "allowed", reason: "ok" }), true)
  })()
  const run = await ctx.runManager.start(session.id, "run it")
  await resolving
  assertEquals(await run.done, { status: "completed", answer: "done" })

  assertEquals(guard.executions(), 1)
  const requested = seen.find((event) => event.type === "approval.requested")
  assert(requested?.type === "approval.requested")
  const { inputDigest, ...request } = requested.request
  assertEquals(request, {
    id: "approval-1",
    sessionId: "asked",
    kind: "shell",
    tool: "run_command",
    summary: "Run run_command",
    details: { argument: "input" },
    // El id de la llamada viaja desde el turno del modelo (M21.6).
    toolCallId: "call-1",
  })
  // La huella es la del input de la llamada (`{}` por defecto), no la del detalle de la tool.
  assertEquals(typeof inputDigest === "string" && /^[0-9a-f]{64}$/.test(inputDigest), true)
  const resolved = seen.find((event) => event.type === "approval.resolved")
  assert(resolved?.type === "approval.resolved")
  assertEquals(resolved.outcome, "allowed")
  assertEquals((await approvalOf(ctx, session.id)).pending(), [])
  await ctx.fiber.dispose()
})

Deno.test("una decisión denied deja la tool sin ejecutar y el run sigue", async () => {
  const guard = guardedTool()
  const ctx = await setup({
    composition: [
      approvalComponent({ createId: () => "approval-2" }),
      sessionTools(guard.definition),
      agentComponent(),
    ],
    sessionId: "denied",
  })
  const session = await ctx.sessionStore.create()
  const resolving = (async () => {
    const requested = await waitFor(ctx, "approval.requested")
    const approval = await approvalOf(ctx, requested.sessionId)
    approval.resolve(requested.request.id, { outcome: "denied", reason: "not now" })
  })()
  const run = await ctx.runManager.start(session.id, "run it")
  await resolving

  assertEquals(await run.done, { status: "completed", answer: "done" })
  assertEquals(guard.executions(), 0)
  assertEquals(toolResult(session).includes("denied: not now"), true)
  await ctx.fiber.dispose()
})

Deno.test("una aprobación resuelta deja un registro durable antes del resultado de la tool", async () => {
  const guard = guardedTool()
  const fileSystem = new MemorySessionFileSystem()
  const ctx = await setup({
    composition: [
      approvalComponent({ createId: () => "approval-audit" }),
      sessionTools(guard.definition),
      agentComponent(),
    ],
    sessionId: "audit",
    fileSystem,
  })
  const session = await ctx.sessionStore.create()
  const resolving = (async () => {
    const requested = await waitFor(ctx, "approval.requested")
    const approval = await approvalOf(ctx, requested.sessionId)
    assertEquals(
      approval.resolve("approval-audit", { outcome: "allowed", reason: "ok", scope: "once" }),
      true,
    )
  })()
  const run = await ctx.runManager.start(session.id, "run it")
  await resolving
  assertEquals(await run.done, { status: "completed", answer: "done" })

  const records = sessionRecords(fileSystem, session.id)
  const index = records.findIndex((record) => record.type === "approval")
  assert(index >= 0, "el .jsonl no contiene el registro de aprobación")
  assertEquals(records[index].approval, {
    approvalId: "approval-audit",
    kind: "shell",
    tool: "run_command",
    summary: "Run run_command",
    outcome: "allowed",
    reason: "ok",
    // SHA-256 de `{}`: el input de la llamada, no el detalle declarado por la tool.
    inputDigest: "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a",
    scope: "once",
    decidedBy: "client",
  })
  // La solicitud se audita antes de que la tool reciba el `allowed`: el registro precede al
  // mensaje `tool` en el mismo archivo.
  const toolIndex = records.findIndex((record) =>
    record.type === "message" && (record.message as { role?: string }).role === "tool"
  )
  assert(toolIndex > index, "el registro de aprobación debe preceder al resultado de la tool")
  await ctx.fiber.dispose()
})

Deno.test("el plazo deja el registro con decidedBy timeout", async () => {
  const guard = guardedTool()
  const fileSystem = new MemorySessionFileSystem()
  const ctx = await setup({
    composition: [
      approvalComponent({ timeoutMs: 20, createId: () => "approval-timeout" }),
      sessionTools(guard.definition),
      agentComponent(),
    ],
    sessionId: "audit-timeout",
    fileSystem,
  })
  const session = await ctx.sessionStore.create()
  const run = await ctx.runManager.start(session.id, "run it")
  assertEquals(await run.done, { status: "completed", answer: "done" })

  const audit = approvalAudit(fileSystem, session.id)
  assertEquals(audit.approvalId, "approval-timeout")
  assertEquals(audit.outcome, "denied")
  assertEquals(audit.decidedBy, "timeout")
  await ctx.fiber.dispose()
})

Deno.test("la aprobación de un artefacto lleva id@hash a la solicitud y al registro", async () => {
  const artifact = { id: "line_count", hash: "0123456789abcdef", scope: "session" as const }
  const guard = guardedTool({ artifact })
  const fileSystem = new MemorySessionFileSystem()
  const ctx = await setup({
    composition: [
      approvalComponent({ createId: () => "approval-artifact" }),
      sessionTools(guard.definition),
      agentComponent(),
    ],
    sessionId: "audit-artifact",
    fileSystem,
  })
  const session = await ctx.sessionStore.create()
  const requested = waitFor(ctx, "approval.requested")
  const run = await ctx.runManager.start(session.id, "run it")
  const event = await requested
  assert(event.type === "approval.requested")
  assertEquals(event.request.artifact, artifact)
  assertEquals(
    (await approvalOf(ctx, session.id)).resolve(event.request.id, { outcome: "allowed" }),
    true,
  )
  assertEquals(await run.done, { status: "completed", answer: "done" })

  assertEquals(approvalAudit(fileSystem, session.id).artifact, artifact)
  await ctx.fiber.dispose()
})

Deno.test("una decisión de workspace persiste la regla y la sesión la aplica después", async () => {
  const guard = guardedTool()
  const store = new MemoryRuleStore()
  const fileSystem = new MemorySessionFileSystem()
  const ctx = await setup({
    composition: [
      approvalComponent({ createId: () => "approval-workspace" }),
      sessionTools(guard.definition),
      agentComponent(),
    ],
    sessionId: "workspace-rule",
    fileSystem,
    approvalRules: store,
  })
  const session = await ctx.sessionStore.create()
  const requested: string[] = []
  ctx.events.subscribe((event) => {
    if (event.type === "approval.requested") requested.push(event.request.id)
  })

  const resolving = (async () => {
    const event = await waitFor(ctx, "approval.requested")
    const approval = await approvalOf(ctx, event.sessionId)
    assertEquals(approval.scopes(), ["once", "workspace"])
    assertEquals(
      approval.resolve(event.request.id, { outcome: "allowed", scope: "workspace" }),
      true,
    )
  })()
  const run = await ctx.runManager.start(session.id, "run it")
  await resolving
  assertEquals(await run.done, { status: "completed", answer: "done" })

  // La regla queda atada a la operación exacta: clase, tool y huella del input `{}`.
  const rules = [...store.rules.values()]
  assertEquals(rules.length, 1)
  assertEquals(rules[0].kind, "shell")
  assertEquals(rules[0].tool, "run_command")
  assertEquals(rules[0].inputDigest, await approvalInputDigest({}))
  assertEquals(rules[0].decision, "allow")
  // El registro durable declara el ámbito efectivo, no el que se pidió.
  assertEquals(approvalAudit(fileSystem, session.id).scope, "workspace")

  // La misma operación en la llamada siguiente no vuelve a preguntar.
  assertEquals(guard.executions(), 1)
  await session.tools.execute("run_command", {})
  assertEquals(guard.executions(), 2)
  assertEquals(requested, ["approval-workspace"])
  await ctx.fiber.dispose()
})

Deno.test("sin decisión dentro del plazo se aplica el desenlace por defecto", async () => {
  const guard = guardedTool()
  const ctx = await setup({
    composition: [
      approvalComponent({ timeoutMs: 20, createId: () => "approval-3" }),
      sessionTools(guard.definition),
      agentComponent(),
    ],
    sessionId: "timeout",
  })
  const resolved = waitFor(ctx, "approval.resolved")
  const session = await ctx.sessionStore.create()
  const run = await ctx.runManager.start(session.id, "run it")

  assertEquals(await run.done, { status: "completed", answer: "done" })
  assertEquals(guard.executions(), 0)
  const settled = await resolved
  assertEquals(settled.outcome, "denied")
  assertEquals(settled.reason?.includes("no decision within 20 ms"), true)
  await ctx.fiber.dispose()
})

Deno.test("cancelar el run cancela la autorización pendiente", async () => {
  const guard = guardedTool()
  const ctx = await setup({
    composition: [
      approvalComponent({ createId: () => "approval-4" }),
      sessionTools(guard.definition),
      agentComponent(),
    ],
    sessionId: "cancelled",
  })
  const session = await ctx.sessionStore.create()
  const cancelled = waitFor(ctx, "approval.resolved")
  const requested = waitFor(ctx, "approval.requested")
  const run = await ctx.runManager.start(session.id, "run it")
  await requested

  assertEquals(ctx.runManager.cancel(session.id), true)
  assertEquals(await run.done, { status: "cancelled" })
  assertEquals(guard.executions(), 0)
  assertEquals((await cancelled).outcome, "cancelled")
  // La solicitud se retiró de pendientes: el cliente que llegue tarde no la ve.
  assertEquals((await approvalOf(ctx, session.id)).pending(), [])
  await ctx.fiber.dispose()
})

Deno.test("el servicio resuelve una sola vez y rechaza ids desconocidos", async () => {
  const ctx = await setup({
    composition: [approvalComponent({ createId: () => "approval-5" }), agentComponent()],
    sessionId: "service",
  })
  const session = await ctx.sessionStore.create()
  const approval = await approvalOf(ctx, session.id)
  assertEquals(approval.resolve("unknown", { outcome: "allowed" }), false)

  const requested = waitFor(ctx, "approval.requested")
  const decision = approval.request({ sessionId: session.id, kind: "fs.write", summary: "Write" })
  await requested
  assertEquals(approval.pending().map((request) => request.kind), ["fs.write"])
  assertEquals(approval.resolve("approval-5", { outcome: "denied", reason: "no" }), true)
  assertEquals(await decision, { outcome: "denied", reason: "no" })
  // Una solicitud es de un solo uso: la segunda resolución no cambia nada.
  assertEquals(approval.resolve("approval-5", { outcome: "allowed" }), false)
  assertEquals(approval.pending(), [])
  await ctx.fiber.dispose()
})

Deno.test("una solicitud ya cancelada no se publica", async () => {
  const ctx = await setup({
    composition: [approvalComponent({ createId: () => "approval-6" }), agentComponent()],
    sessionId: "pre-aborted",
  })
  const session = await ctx.sessionStore.create()
  const approval = await approvalOf(ctx, session.id)
  const events: string[] = []
  ctx.events.subscribe((event) => events.push(event.type))

  const controller = new AbortController()
  controller.abort()
  assertEquals(
    await approval.request(
      { sessionId: session.id, kind: "shell", summary: "Run" },
      controller.signal,
    ),
    { outcome: "cancelled", reason: "the run was cancelled" },
  )
  assertEquals(events.includes("approval.requested"), false)
  await ctx.fiber.dispose()
})

Deno.test("cada sesión ve solo las llamadas de su propio ámbito de hooks", async () => {
  const seen: string[] = []
  const tool = guardedTool({ name: "second", requires: false })
  const ctx = await setup({
    llm: toolCallLlm("second"),
    composition: [
      sessionObserver(seen),
      approvalComponent({ policy: () => "allow" }),
      sessionTools(tool.definition),
      agentComponent(),
    ],
    sessionId: "first-session",
    createId: (() => {
      let next = 0
      return () => `session-${++next}`
    })(),
  })
  // El bus raíz no ve ningún despacho: los hooks viven en el ámbito de la sesión.
  const rootSeen: string[] = []
  ctx.events.on("tools.pre_execute", (decision) => {
    rootSeen.push(decision.request.sessionId)
  })
  const store = ctx.sessionStore
  const one = await store.create()
  const two = await store.create()
  // El observador de cada sesión anota su identidad y la sesión despachada: solo pueden coincidir.
  const run = await ctx.runManager.start(two.id, "run it")
  assertEquals(await run.done, { status: "completed", answer: "done" })
  assertEquals(one.id === two.id, false)
  assertEquals(seen, [`${two.id}:${two.id}`])
  assertEquals(rootSeen, [])
  // El servicio es por sesión: cada árbol monta el suyo, así que las solicitudes pendientes no se
  // mezclan aunque la composición (el componente) sea la misma.
  const firstApproval = (await store.open(one.id))?.service("approval")
  const secondApproval = (await store.open(two.id))?.service("approval")
  assert(firstApproval !== undefined && secondApproval !== undefined)
  assertEquals(firstApproval !== secondApproval, true)
  assertEquals(firstApproval.pending(), [])
  assertEquals(secondApproval.pending(), [])
  await ctx.fiber.dispose()
})

Deno.test("una tool registrada en el árbol raíz conserva su approval en la sesión", async () => {
  const guard = guardedTool()
  const ctx = await setup({
    tools: [guard.definition],
    composition: [approvalComponent({ policy: () => "deny" }), agentComponent()],
    sessionId: "rooted",
  })
  const session = await ctx.sessionStore.create()
  const run = await ctx.runManager.start(session.id, "run it")
  assertEquals(await run.done, { status: "completed", answer: "done" })
  // La declaración no se pierde al copiar el registro raíz al de la sesión.
  assertEquals(guard.executions(), 0)
  assertEquals(toolResult(session).includes("policy denies shell"), true)
  await ctx.fiber.dispose()
})

Deno.test("una tool sin approval se ejecuta sin pasar por la política", async () => {
  const ctx = await setup({
    llm: toolCallLlm("calculate", "1 + 2"),
    composition: [
      approvalComponent({ policy: () => "deny", createId: () => "unused" }),
      agentComponent(),
    ],
    sessionId: "unguarded",
  })
  const session = await ctx.sessionStore.create()
  const run = await ctx.runManager.start(session.id, "calculate")
  assertEquals(await run.done, { status: "completed", answer: "done" })
  assertEquals(toolResult(session), "1")
  await ctx.fiber.dispose()
})

Deno.test("un observador de política puede vetar una tool sin approval declarado", async () => {
  const guard = guardedTool({ requires: false })
  const policy: Component = {
    inject: ["events"],
    provide: [],
    apply: async function* (ctx) {
      yield ctx.events.on("tools.pre_execute", () => veto("blocked by policy"))
    },
  }
  const ctx = await setup({
    composition: [policy, sessionTools(guard.definition), agentComponent()],
    sessionId: "vetoed",
  })
  const session = await ctx.sessionStore.create()
  const run = await ctx.runManager.start(session.id, "run it")
  assertEquals(await run.done, { status: "completed", answer: "done" })
  assertEquals(guard.executions(), 0)
  assertEquals(toolResult(session).includes("blocked by policy"), true)
  await ctx.fiber.dispose()
})

Deno.test("una política que lanza no autoriza nada", async () => {
  const guard = guardedTool()
  const ctx = await setup({
    composition: [
      approvalComponent({
        policy: () => {
          throw new Error("policy exploded")
        },
      }),
      sessionTools(guard.definition),
      agentComponent(),
    ],
    sessionId: "policy-crash",
  })
  const session = await ctx.sessionStore.create()
  const run = await ctx.runManager.start(session.id, "run it")
  assertEquals(await run.done, { status: "completed", answer: "done" })
  assertEquals(guard.executions(), 0)
  assertEquals(toolResult(session).includes("policy exploded"), true)
  // El fallo del observador queda contabilizado, como cualquier otro hook.
  assertEquals(ctx.events.observerErrors(), 1)
  await ctx.fiber.dispose()
})

Deno.test("un observador que devuelve un valor que no es el sobre no autoriza", async () => {
  const guard = guardedTool()
  const broken: Component = {
    inject: ["events"],
    provide: [],
    apply: async function* (ctx) {
      // Un observador escrito en JS puede devolver cualquier cosa; el registro no puede confiar en
      // la forma del valor del waterfall.
      yield ctx.events.on("tools.pre_execute", () => null as unknown as void)
    },
  }
  const ctx = await setup({
    composition: [broken, sessionTools(guard.definition), agentComponent()],
    sessionId: "broken-observer",
  })
  const session = await ctx.sessionStore.create()
  const run = await ctx.runManager.start(session.id, "run it")
  assertEquals(await run.done, { status: "completed", answer: "done" })
  assertEquals(guard.executions(), 0)
  assertEquals(toolResult(session).includes("no authorization decision was taken"), true)
  await ctx.fiber.dispose()
})

Deno.test("descargar la capacidad cancela las solicitudes pendientes", async () => {
  const ctx = await setup({
    composition: [approvalComponent({ createId: () => "approval-7" }), agentComponent()],
    sessionId: "teardown",
  })
  const session = await ctx.sessionStore.create()
  const approval = await approvalOf(ctx, session.id)
  const requested = waitFor(ctx, "approval.requested")
  const resolved = waitFor(ctx, "approval.resolved")
  const decision = approval.request({ sessionId: session.id, kind: "shell", summary: "Run" })
  await requested

  // Descargar el árbol cierra la solicitud: sin esto el plazo quedaría vivo hasta vencer.
  const managed = await ctx.sessionStore.open(session.id)
  assert(managed !== undefined)
  await managed.dispose()
  assertEquals(await decision, {
    outcome: "cancelled",
    reason: "the approval capability was unloaded",
  })
  assertEquals((await resolved).outcome, "cancelled")
  assertEquals(ctx.events.observerErrors(), 0)
  await ctx.fiber.dispose()
})

Deno.test("una resolución en el mismo tick no adelanta el frame del desenlace", async () => {
  const guard = guardedTool()
  const ctx = await setup({
    composition: [
      approvalComponent({ createId: () => "ordering" }),
      sessionTools(guard.definition),
      agentComponent(),
    ],
    sessionId: "ordering",
  })
  const session = await ctx.sessionStore.create()
  const approval = await approvalOf(ctx, session.id)
  // Auto-aprobador: resuelve de forma **sincrónica** dentro del despacho de `approval.requested`,
  // así que `approval.resolved` se publica anidado. El frame del desenlace no puede adelantar al
  // de la solicitud: un cliente que case primero el desenlace dejaría la tarjeta colgada.
  ctx.events.subscribe((event) => {
    if (event.type !== "approval.requested") return
    approval.resolve(event.request.id, { outcome: "allowed", reason: "auto" })
  })

  const stream = ctx.events.stream({ sessionId: session.id, since: ctx.events.lastSeq() })
  const iterator = stream.events[Symbol.asyncIterator]()
  const run = await ctx.runManager.start(session.id, "run it")
  assertEquals(await run.done, { status: "completed", answer: "done" })

  const frames: string[] = []
  const both = () => frames.includes("approval.requested") && frames.includes("approval.resolved")
  while (!both() && frames.length < 8) {
    const next = await withTimeout(iterator.next())
    if (next.done) break
    frames.push(next.value.event.type)
  }
  assertEquals(
    frames.filter((type) => type.startsWith("approval.")),
    ["approval.requested", "approval.resolved"],
  )
  stream.close()
  await ctx.fiber.dispose()
})

Deno.test("un clasificador de autorización que lanza deniega con código estable", async () => {
  let executions = 0
  const broken: ToolDefinition = {
    name: "broken_classifier",
    description: "Fake tool whose classifier throws",
    approval: () => {
      throw new Error("classifier exploded")
    },
    execute: () => {
      executions += 1
      return "ran"
    },
  }
  const ctx = await setup({
    composition: [
      approvalComponent({ policy: () => "allow" }),
      sessionTools(broken),
      agentComponent(),
    ],
    sessionId: "broken-classifier",
  })
  const session = await ctx.sessionStore.create()
  const managed = await ctx.sessionStore.open(session.id)
  assert(managed !== undefined)
  const failure = await managed.tools.execute("broken_classifier", {}).then(
    () => undefined,
    (error: unknown) => error,
  )
  // El clasificador que falla no autoriza, y el diagnóstico llega con el código del seam en vez de
  // como un error crudo indistinguible de un fallo interno.
  assert(failure instanceof HarnessError)
  assertEquals(failure.code, "permission_denied")
  assertEquals(failure.message.includes("classifier exploded"), true)
  assertEquals(failure.message.includes("was not authorized"), true)
  assertEquals(executions, 0)
  await ctx.fiber.dispose()
})

Deno.test("el plazo puede cerrar la solicitud como cancelada", async () => {
  const guard = guardedTool()
  const ctx = await setup({
    composition: [
      approvalComponent({
        timeoutMs: 20,
        defaultOutcome: "cancelled",
        createId: () => "approval-8",
      }),
      sessionTools(guard.definition),
      agentComponent(),
    ],
    sessionId: "timeout-cancelled",
  })
  const resolved = waitFor(ctx, "approval.resolved")
  const session = await ctx.sessionStore.create()
  const run = await ctx.runManager.start(session.id, "run it")
  assertEquals(await run.done, { status: "completed", answer: "done" })
  assertEquals(guard.executions(), 0)
  assertEquals((await resolved).outcome, "cancelled")
  assertEquals(toolResult(session).includes("cancelled"), true)
  await ctx.fiber.dispose()
})

Deno.test("el componente valida sus opciones al construirse", () => {
  assertEquals(
    (() => {
      try {
        approvalComponent({ timeoutMs: 0 })
        return "no-throw"
      } catch (error) {
        return error instanceof RangeError ? "range" : "other"
      }
    })(),
    "range",
  )
  // Un plazo que autoriza sería fail-open: el desenlace por defecto solo puede no autorizar.
  assertEquals(
    (() => {
      try {
        approvalComponent({ defaultOutcome: "allowed" as "denied" })
        return "no-throw"
      } catch {
        return "throw"
      }
    })(),
    "throw",
  )
  // El temporizador de la plataforma desborda por encima de 2^31-1 y el plazo vencería de inmediato.
  assertEquals(
    (() => {
      try {
        approvalComponent({ timeoutMs: MAX_TIMEOUT_MS + 1 })
        return "no-throw"
      } catch (error) {
        return error instanceof RangeError ? "range" : "other"
      }
    })(),
    "range",
  )
  assertEquals(approvalComponent({ timeoutMs: MAX_TIMEOUT_MS }).provide, ["approval"])
  const component = approvalComponent()
  assertEquals(component.inject, ["events"])
  assertEquals(component.provide, ["approval"])
})

Deno.test("el store expone los servicios de la sesión y no inventa los ausentes", async () => {
  const ctx = await setup({
    composition: [approvalComponent({ policy: () => "allow" }), agentComponent()],
    sessionId: "services",
  })
  const session = await ctx.sessionStore.create()
  const managed = await ctx.sessionStore.open(session.id)
  assertEquals(managed?.service("approval") !== undefined, true)
  assertEquals(managed?.service("llm") !== undefined, true)
  assertEquals(managed?.service("http"), undefined)
  // La composición no monta `fs`: pedirlo no lanza, devuelve `undefined`.
  assertEquals(managed?.service("fs"), undefined)
  await ctx.fiber.dispose()
})

Deno.test("la composición por defecto no monta approval", async () => {
  const ctx = Context.create()
  await installBase(ctx, echoLlm())
  await installStorage(ctx, new MemorySessionFileSystem())
  const session = await ctx.sessionStore.create()
  const managed = await ctx.sessionStore.open(session.id)
  assertEquals(managed?.service("approval"), undefined)
  assertEquals(managed?.tools.list().map((tool) => tool.name), ["calculate"])
  await ctx.fiber.dispose()
})

Deno.test("el ámbito de hooks publica en el stream de transporte", async () => {
  const ctx = await setup({
    composition: [approvalComponent({ policy: () => "allow" }), agentComponent()],
    sessionId: "transport",
  })
  const session = await ctx.sessionStore.create()
  const stream = ctx.events.stream()
  const iterator = stream.events[Symbol.asyncIterator]()
  const run = await ctx.runManager.start(session.id, "hola")
  assertEquals(await run.done, { status: "completed", answer: "done" })
  const first = await iterator.next()
  assertEquals(first.done, false)
  assertEquals(first.value?.event.type, "run.started")
  stream.close()
  await ctx.fiber.dispose()
})

Deno.test("un details que no serializa se sustituye antes de publicar la solicitud", async () => {
  const circular: Record<string, unknown> = { command: "ls" }
  circular.self = circular
  const cases: ReadonlyArray<readonly [string, unknown]> = [
    ["circular", circular],
    ["bigint", { bytes: 4096n }],
  ]
  for (const [label, details] of cases) {
    const guard = guardedTool({ details })
    const ctx = await setup({
      composition: [
        approvalComponent({ createId: () => `approval-${label}` }),
        sessionTools(guard.definition),
        agentComponent(),
      ],
      sessionId: label,
    })
    const seen: HarnessEvent[] = []
    ctx.events.subscribe((event) => seen.push(event))
    const session = await ctx.sessionStore.create()
    const resolving = (async () => {
      const requested = await waitFor(ctx, "approval.requested")
      // El detalle no puede viajar: el evento se publica con la marca y el resto se conserva, así
      // que el transporte puede serializarlo y la persona sigue teniendo `kind` y `summary`.
      assertEquals(requested.request.details, UNSERIALIZABLE)
      assertEquals(requested.request.kind, "shell")
      JSON.stringify(requested)
      const approval = await approvalOf(ctx, requested.sessionId)
      assertEquals(approval.resolve(requested.request.id, { outcome: "allowed" }), true)
    })()
    const run = await ctx.runManager.start(session.id, "run it")
    await resolving
    assertEquals(await run.done, { status: "completed", answer: "done" })
    assertEquals(guard.executions(), 1)
    assertEquals(seen.some((event) => event.type === "approval.resolved"), true)
    await ctx.fiber.dispose()
  }
})

Deno.test("un veredicto de política inválido deniega en el acto", async () => {
  const guard = guardedTool()
  const ctx = await setup({
    composition: [
      // La política es código de la aplicación y puede llegar desde JS: el tipo no la hace segura.
      approvalComponent({
        policy: (() => "maybe") as unknown as ApprovalPolicy,
        timeoutMs: 60_000,
      }),
      sessionTools(guard.definition),
      agentComponent(),
    ],
    sessionId: "invalid-verdict",
  })
  const events: string[] = []
  ctx.events.subscribe((event) => events.push(event.type))
  const session = await ctx.sessionStore.create()
  const run = await ctx.runManager.start(session.id, "run it")

  // Con el defecto esto esperaría el plazo entero: el tope convierte la regresión en un fallo.
  assertEquals(await withTimeout(run.done, 1500), { status: "completed", answer: "done" })
  assertEquals(guard.executions(), 0)
  // El motivo lleva el veredicto: el texto del transcript escapa las comillas al ser JSON.
  assertEquals(toolResult(session).includes("policy returned an invalid verdict"), true)
  assertEquals(toolResult(session).includes("maybe"), true)
  // Un veredicto inválido no consulta: no se publica ninguna solicitud que nadie pidió.
  assertEquals(events.includes("approval.requested"), false)
  await ctx.fiber.dispose()
})

Deno.test("una declaración de autorización incompleta se deniega sin publicar la solicitud", async () => {
  let executions = 0
  const incomplete: ToolDefinition = {
    name: "incomplete",
    description: "Fake tool whose approval declaration has no kind nor summary",
    approval: () => ({}) as ToolApproval,
    execute: () => {
      executions += 1
      return "ran"
    },
  }
  const ctx = await setup({
    llm: toolCallLlm("incomplete"),
    // La política autorizaría: lo que falta es lo que la tool declaró.
    composition: [
      approvalComponent({ policy: () => "allow" }),
      sessionTools(incomplete),
      agentComponent(),
    ],
    sessionId: "incomplete-declaration",
  })
  const events: string[] = []
  ctx.events.subscribe((event) => events.push(event.type))
  const session = await ctx.sessionStore.create()
  const run = await ctx.runManager.start(session.id, "run it")
  assertEquals(await run.done, { status: "completed", answer: "done" })
  assertEquals(executions, 0)
  assertEquals(toolResult(session).includes("the tool declared an incomplete approval"), true)
  assertEquals(events.includes("approval.requested"), false)
  await ctx.fiber.dispose()
})

Deno.test("un id de solicitud duplicado no pisa la pendiente y trae código estable", async () => {
  const ctx = await setup({
    composition: [approvalComponent({ createId: () => "same" }), agentComponent()],
    sessionId: "duplicate",
  })
  const session = await ctx.sessionStore.create()
  const approval = await approvalOf(ctx, session.id)
  const first = approval.request({ sessionId: session.id, kind: "shell", summary: "Run" })
  const failure = await approval
    .request({ sessionId: session.id, kind: "shell", summary: "Run" })
    .then(() => undefined, (error: unknown) => error)

  // Un llamador directo del servicio no pasa por el seam, que sí traduce cualquier fallo del
  // observador a `permission_denied`: el servicio entrega el código estable que le corresponde.
  assert(failure instanceof HarnessError)
  assertEquals(failure.code, "conflict")
  assertEquals(approval.pending().map((request) => request.id), ["same"])
  assertEquals(approval.resolve("same", { outcome: "denied" }), true)
  assertEquals((await first).outcome, "denied")
  await ctx.fiber.dispose()
})

Deno.test("authorize aplica la política y solo consulta cuando la política pide ask", async () => {
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  await ctx.use(approvalComponent({
    policy: (context) => context.kind === "shell" ? "ask" : "allow",
    createId: () => "direct-1",
  })).await()
  const seen: HarnessEvent[] = []
  ctx.events.subscribe((event) => seen.push(event))

  // Es la puerta que usa una capacidad fuera del seam (6.3): `allow` decide sin publicar nada.
  assertEquals(
    await ctx.approval.authorize({ sessionId: "s1", kind: "fs.read", summary: "read" }),
    { outcome: "allowed", reason: "policy allows fs.read" },
  )
  assertEquals(seen, [])

  const resolving = (async () => {
    const requested = await nextEvent(ctx, "approval.requested")
    assert(requested.type === "approval.requested")
    assertEquals(requested.request, {
      id: "direct-1",
      sessionId: "s1",
      kind: "shell",
      summary: "run",
      details: { argument: "input" },
    })
    assertEquals(ctx.approval.pending().map((request) => request.id), ["direct-1"])
    assertEquals(ctx.approval.resolve("direct-1", { outcome: "allowed", reason: "ok" }), true)
  })()
  assertEquals(
    await ctx.approval.authorize({
      sessionId: "s1",
      kind: "shell",
      summary: "run",
      details: { argument: "input" },
    }),
    { outcome: "allowed", reason: "ok" },
  )
  await resolving
  await ctx.fiber.dispose()
})

Deno.test("authorize recibe tool e input, y un veredicto inválido deniega en el acto", async () => {
  const contexts: unknown[] = []
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  await ctx.use(approvalComponent({
    policy: (context) => {
      contexts.push(context)
      // Un veredicto que el tipo no admite, como el de una política escrita en JS.
      return "maybe" as unknown as "ask"
    },
  })).await()
  const seen: string[] = []
  ctx.events.subscribe((event) => seen.push(event.type))

  assertEquals(
    await ctx.approval.authorize({
      sessionId: "s1",
      kind: "shell",
      tool: "run_command",
      input: { command: "echo" },
      summary: "run",
    }),
    { outcome: "denied", reason: 'policy returned an invalid verdict: "maybe"' },
  )
  // La política decide por la operación completa y un veredicto inválido no abre plazo ni consulta.
  assertEquals(contexts, [{
    kind: "shell",
    sessionId: "s1",
    tool: "run_command",
    input: { command: "echo" },
    summary: "run",
  }])
  assertEquals(seen, [])
  assertEquals(ctx.approval.pending(), [])
  await ctx.fiber.dispose()
})

Deno.test("policy() devuelve la política viva, no una copia del montaje", async () => {
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  await ctx.use(approvalComponent()).await()
  const context = {
    kind: "fs.write",
    sessionId: "s1",
    tool: "write_file",
    input: null,
    summary: "write",
  }

  // Sin política, el montaje decide `ask`; un árbol derivado la lee para degradarla.
  assertEquals(ctx.approval.policy()(context), "ask")
  ctx.approval.update({ policy: () => "allow" })
  assertEquals(ctx.approval.policy()(context), "allow")
  ctx.approval.update({ policy: () => "deny" })
  assertEquals(ctx.approval.policy()(context), "deny")
  await ctx.fiber.dispose()
})

/* ---- Modo automático de la sesión ------------------------------------ */

Deno.test("el modo automático autoriza sin publicar una solicitud y deja la auditoría", async () => {
  const guard = guardedTool()
  const files = new MemorySessionFileSystem()
  const events: string[] = []
  const ctx = await setup({
    composition: [
      approvalComponent({ auto: true }),
      sessionTools(guard.definition),
      agentComponent(),
    ],
    sessionId: "auto-allow",
    fileSystem: files,
  })
  ctx.events.subscribe((event) => events.push(event.type))
  const session = await ctx.sessionStore.create()
  const run = await ctx.runManager.start(session.id, "run it")
  assertEquals(await run.done, { status: "completed", answer: "done" })

  // La tool corre sin tarjeta: el modo automático concede el `ask` de la política.
  assertEquals(guard.executions(), 1)
  assertEquals(events.includes("approval.requested"), false)
  // Pero no es silencio: el registro durable dice quién autorizó y con qué huella.
  const audit = approvalAudit(files, "auto-allow")
  assertEquals(audit.decidedBy, "auto")
  assertEquals(audit.outcome, "allowed")
  assertEquals(audit.kind, "shell")
  assertEquals(audit.tool, "run_command")
  assertEquals(typeof audit.approvalId, "string")
  assertEquals(typeof audit.inputDigest, "string")
  assertEquals(audit.scope, undefined)
  await ctx.fiber.dispose()
})

Deno.test("el modo automático no revierte una política deny", async () => {
  const guard = guardedTool()
  const ctx = await setup({
    composition: [
      approvalComponent({ auto: true, policy: () => "deny" }),
      sessionTools(guard.definition),
      agentComponent(),
    ],
    sessionId: "auto-deny",
  })
  const session = await ctx.sessionStore.create()
  const run = await ctx.runManager.start(session.id, "run it")
  assertEquals(await run.done, { status: "completed", answer: "done" })

  // `auto` solo sustituye el `ask`: la política de código sigue decidiendo (D309).
  assertEquals(guard.executions(), 0)
  assertEquals(toolResult(session).includes("denied: policy denies shell"), true)
  await ctx.fiber.dispose()
})

Deno.test("el modo automático sigue preguntando por instalar un artefacto", async () => {
  const guard = guardedTool({ kind: "extension.install" })
  const files = new MemorySessionFileSystem()
  const ctx = await setup({
    composition: [
      approvalComponent({ auto: true, createId: () => "install-1" }),
      sessionTools(guard.definition),
      agentComponent(),
    ],
    sessionId: "auto-install",
    fileSystem: files,
  })
  const requested = waitFor(ctx, "approval.requested")
  const session = await ctx.sessionStore.create()
  const run = await ctx.runManager.start(session.id, "run it")
  const event = await requested
  assertEquals(event.type === "approval.requested" && event.request.id, "install-1")
  assertEquals(event.type === "approval.requested" && event.request.kind, "extension.install")

  const approval = await approvalOf(ctx, session.id)
  assertEquals(approval.resolve("install-1", { outcome: "allowed" }), true)
  assertEquals(await run.done, { status: "completed", answer: "done" })
  assertEquals(guard.executions(), 1)
  // La aprobación de despliegue es una decisión de una persona, no del modo automático (D167).
  const audit = approvalAudit(files, "auto-install")
  assertEquals(audit.decidedBy, "client")
  await ctx.fiber.dispose()
})

Deno.test("update cambia el modo automático en vivo y rechaza un valor que no es booleano", async () => {
  const ctx = await setup({
    composition: [approvalComponent(), agentComponent()],
    sessionId: "auto-live",
  })
  const session = await ctx.sessionStore.create()
  const approval = await approvalOf(ctx, session.id)

  // Sin opción, la sesión pregunta: `auto()` es la lectura viva del modo.
  assertEquals(approval.auto(), false)
  approval.update({ auto: true })
  assertEquals(approval.auto(), true)
  assertEquals(
    await approval.authorize({ sessionId: session.id, kind: "shell", summary: "run" }),
    { outcome: "allowed", reason: "session auto-approval for shell" },
  )
  approval.update({ auto: false })
  assertEquals(approval.auto(), false)

  // El modo cambia quién autoriza: un valor que no es booleano no puede leerse por verdad.
  assertThrows(
    () => approval.update({ auto: "yes" } as never),
    TypeError,
    "auto must be a boolean",
  )
  await ctx.fiber.dispose()
})

Deno.test("approvalComponent valida el modo automático en el montaje", () => {
  assertThrows(
    () => approvalComponent({ auto: "yes" as never }),
    TypeError,
    "auto must be a boolean",
  )
})
