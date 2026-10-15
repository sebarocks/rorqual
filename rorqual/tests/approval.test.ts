/**
 * Pruebas de la entrega 6.2: la capacidad `approval` y su seam en la ejecución de tools.
 *
 * Las tools son falsas y cuentan ejecuciones, así que «no se ejecutó» es una aserción directa y no
 * una inferencia. Los plazos son reales pero cortos, y los ids se inyectan para que las aserciones
 * sean deterministas. Los transportes (HTTP, CLI, web) se prueban en sus propios archivos.
 */
import { assert, assertEquals } from "@std/assert"
import { type Component, Context } from "@stroma/core"
import {
  agentComponent,
  approvalComponent,
  type ApprovalService,
  HarnessError,
  type HarnessEvent,
  type Llm,
  type SessionConfig,
  type ToolDefinition,
  veto,
} from "../mod.ts"
import "../src/contracts.ts"
import {
  echoLlm,
  installBase,
  installStorage,
  MemorySessionFileSystem,
  withTimeout,
} from "./support/harness.ts"

/** Tool falsa que declara la autorización que requiere y cuenta sus ejecuciones. */
function guardedTool(options: {
  readonly name?: string
  readonly kind?: string
  readonly requires?: boolean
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
          details: { argument: "input" },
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
}

async function setup(options: SetupOptions): Promise<Context> {
  const ctx = Context.create()
  await installBase(ctx, options.llm ?? toolCallLlm("run_command"))
  for (const tool of options.tools ?? []) ctx.tools.register(tool)
  await installStorage(ctx, new MemorySessionFileSystem(), {
    composition: options.composition,
    createId: options.createId ?? (() => options.sessionId),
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
  assertEquals(requested.request, {
    id: "approval-1",
    sessionId: "asked",
    kind: "shell",
    tool: "run_command",
    summary: "Run run_command",
    details: { argument: "input" },
  })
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
  assertEquals(managed?.service("httpServer"), undefined)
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
