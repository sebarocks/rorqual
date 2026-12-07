/**
 * Tool calls externos en el run manager (corte 4 de A2UI, D295).
 *
 * El run de un call externo no tiene modelo: apunta el turno, ejecuta la tool con el mismo ejecutor
 * y la misma política que una llamada del agente, y publica el mismo ciclo `run.*`. Lo que se prueba
 * aquí es exactamente eso, con tools falsas que cuentan ejecuciones.
 */
import { assert, assertEquals } from "@std/assert"
import { type Component, Context } from "../src/contracts.ts"
import {
  agentComponent,
  approvalComponent,
  type ApprovalService,
  HarnessError,
  type HarnessEvent,
  type Llm,
  type ToolDefinition,
} from "../mod.ts"
import "../src/contracts.ts"
import {
  installBase,
  installStorage,
  MemorySessionFileSystem,
  nextEvent,
  withTimeout,
} from "./support/harness.ts"

/** Tool falsa que declara aprobación y cuenta sus ejecuciones. */
function guardedTool(name = "write_file"): {
  readonly definition: ToolDefinition
  readonly executions: () => number
} {
  let executions = 0
  return {
    executions: () => executions,
    definition: {
      name,
      description: "Fake guarded tool",
      approval: () => ({ kind: "fs.write", summary: `Write ${name}` }),
      execute(input) {
        executions += 1
        return { written: (input as { readonly path?: string }).path ?? "" }
      },
    },
  }
}

/** Componente de sesión que registra tools en el registro de la sesión. */
function sessionTools(...definitions: readonly ToolDefinition[]): Component {
  return {
    inject: ["tools"],
    provide: [],
    apply: async function* (ctx) {
      for (const definition of definitions) yield ctx.tools.register(definition)
    },
  }
}

async function setup(
  composition: readonly Component[],
  complete: Llm["complete"] = () => Promise.resolve({ content: "unused" }),
): Promise<Context> {
  const ctx = Context.create()
  await installBase(ctx, { complete })
  await installStorage(ctx, new MemorySessionFileSystem(), { composition })
  return ctx
}

/** Servicio de aprobación de una sesión abierta; falla la prueba si la composición no lo monta. */
async function approvalOf(ctx: Context, sessionId: string): Promise<ApprovalService> {
  const managed = await ctx.sessionStore.open(sessionId)
  const approval = managed?.service("approval")
  assert(approval !== undefined, "la sesión no publica 'approval'")
  return approval
}

Deno.test("invokeTool apunta el turno, ejecuta la tool con aprobación y publica el run", async () => {
  const guard = guardedTool()
  const ctx = await setup([
    approvalComponent({ createId: () => "approval-surface" }),
    sessionTools(guard.definition),
    agentComponent(),
  ])
  try {
    const session = await ctx.sessionStore.create()
    const types: string[] = []
    ctx.events.subscribe((event) => types.push(event.type))
    const requested = nextEvent(ctx, "approval.requested")
    const run = await ctx.runManager.invokeTool(
      session.id,
      "Acción de superficie: write_file",
      { id: "surface-call-1", name: "write_file", input: { path: "/workspace/nota.txt" } },
    )

    const request = (await requested) as Extract<HarnessEvent, { type: "approval.requested" }>
    assertEquals(request.request.tool, "write_file")
    assertEquals(request.request.kind, "fs.write")
    assertEquals(request.request.toolCallId, "surface-call-1")
    assertEquals(guard.executions(), 0, "la tool no puede correr antes de autorizarse")

    const approval = await approvalOf(ctx, session.id)
    assert(approval.resolve("approval-surface", { outcome: "allowed" }))
    assertEquals(await withTimeout(run.done), {
      status: "completed",
      answer: '{"written":"/workspace/nota.txt"}',
    })

    assertEquals(guard.executions(), 1)
    const messages = session.session.messages()
    assertEquals(messages, [
      { role: "user", content: "Acción de superficie: write_file" },
      {
        role: "assistant",
        content: "",
        toolCalls: [{
          id: "surface-call-1",
          name: "write_file",
          input: { path: "/workspace/nota.txt" },
        }],
      },
      {
        role: "tool",
        name: "write_file",
        toolCallId: "surface-call-1",
        content: '{"written":"/workspace/nota.txt"}',
        toolResult: { written: "/workspace/nota.txt" },
      },
    ])
    for (const type of ["run.started", "run.message", "run.completed", "run.settled"]) {
      assert(types.includes(type), `el run no publicó ${type}`)
    }
    assertEquals(types.filter((type) => type === "run.message").length, 3)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("invokeTool denegado no ejecuta la tool y deja el motivo en el turno", async () => {
  const guard = guardedTool()
  const ctx = await setup([
    approvalComponent({ createId: () => "approval-denied" }),
    sessionTools(guard.definition),
    agentComponent(),
  ])
  try {
    const session = await ctx.sessionStore.create()
    const requested = nextEvent(ctx, "approval.requested")
    const run = await ctx.runManager.invokeTool(
      session.id,
      "Acción de superficie: write_file",
      { id: "surface-call-2", name: "write_file", input: { path: "/workspace/nota.txt" } },
    )
    await requested
    const approval = await approvalOf(ctx, session.id)
    assert(approval.resolve("approval-denied", { outcome: "denied" }))
    const result = await withTimeout(run.done)
    assertEquals(result.status, "completed")
    assertEquals(guard.executions(), 0)
    const tool = session.session.messages().find((message) => message.role === "tool")
    assert(tool !== undefined)
    assert(tool.content.includes("denied"), `motivo visible: ${tool.content}`)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("invokeTool sin tool registrada deja el error como resultado, no como fallo del run", async () => {
  const ctx = await setup([approvalComponent(), agentComponent()])
  try {
    const session = await ctx.sessionStore.create()
    const run = await ctx.runManager.invokeTool(
      session.id,
      "Acción de superficie: missing",
      { id: "surface-call-3", name: "missing", input: {} },
    )
    const result = await withTimeout(run.done)
    assertEquals(result.status, "completed")
    const tool = session.session.messages().find((message) => message.role === "tool")
    assert(tool !== undefined)
    assert(tool.content.includes("Unknown tool"), `error visible: ${tool.content}`)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("invokeTool escribe el uiSnapshot en el turno sin mandarlo al modelo", async () => {
  const guard = guardedTool("echo_note") // sin aprobación: lo que prueba es el transcript
  const ctx = await setup([sessionTools(guard.definition), agentComponent()])
  try {
    const session = await ctx.sessionStore.create()
    const snapshot = {
      surfaceId: "order-card",
      catalogId: "rorqual.dev:a2ui-kit@1",
      tree: [{ id: "root", component: "Card", child: "body" }],
      dataModel: { order: { id: "A-42", note: "Sin stock" } },
      frozenBy: { via: "event", name: "echo_note", componentId: "save" },
    }
    const run = await ctx.runManager.invokeTool(
      session.id,
      "[Acción de superficie] echo_note · superficie order-card",
      { id: "surface-call-1", name: "echo_note", input: {} },
      { uiSnapshot: snapshot },
    )
    assertEquals((await withTimeout(run.done)).status, "completed")
    const user = session.session.messages()[0]
    assertEquals(user?.role, "user")
    assertEquals(user?.uiSnapshot, snapshot)
    // El transcript es lo que se guarda; el snapshot no entra en el texto que ve el modelo.
    assertEquals(user?.content.includes("Sin stock"), false)
    // El turno se apunta con el call explícito y su resultado; el snapshot viaja en el `user`.
    const tool = session.session.messages().find((message) => message.role === "tool")
    assert(tool !== undefined, "el turno no dejó el resultado de la tool")
    assertEquals(tool.name, "echo_note")
    assert(tool.content.includes("no authorization decision was taken"), tool.content)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("start escribe el uiSnapshot en el turno sin mandarlo al modelo", async () => {
  const ctx = await setup([agentComponent()], () => Promise.resolve({ content: "ok" }))
  try {
    const session = await ctx.sessionStore.create()
    const snapshot = {
      surfaceId: "order-card",
      catalogId: "rorqual.dev:a2ui-kit@1",
      tree: [{ id: "root", component: "Card", child: "body" }],
      dataModel: { order: { id: "A-42", note: "Sin stock" } },
      frozenBy: { via: "event", name: "order.cancel", componentId: "cancel" },
    }
    const run = await ctx.runManager.start(session.id, "hola", { uiSnapshot: snapshot })
    assertEquals((await withTimeout(run.done)).status, "completed")
    const user = session.session.messages()[0]
    assertEquals(user?.role, "user")
    assertEquals(user?.uiSnapshot, snapshot)
    // El turno que ve el modelo sigue siendo el texto; el snapshot es metadato del transcript.
    assertEquals(user?.content, "hola")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("el snapshot de un turno externo se rechaza por tamaño sin abrir el run", async () => {
  const ctx = await setup([agentComponent()])
  try {
    const session = await ctx.sessionStore.create()
    const types: string[] = []
    ctx.events.subscribe((event) => types.push(event.type))
    const rejected = await ctx.runManager.start(session.id, "hola", {
      uiSnapshot: { blob: "x".repeat(70 * 1024) },
    }).then(() => undefined, (error: unknown) => error)
    assert(rejected instanceof HarnessError, `no rechazó: ${String(rejected)}`)
    assertEquals(rejected.code, "payload_too_large")
    assertEquals(types, [], "no debía publicar run.started")
    assertEquals(session.session.messages(), [], "no debía escribir el turno")
    // Un turno sin snapshot sigue funcionando igual.
    const plain = await ctx.runManager.start(session.id, "hola")
    assertEquals((await withTimeout(plain.done)).status, "completed")
  } finally {
    await ctx.fiber.dispose()
  }
})
