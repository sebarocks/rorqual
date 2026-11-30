/**
 * Tool calls externos en el run manager (corte 4 de A2UI, D295).
 *
 * El run de un call externo no tiene modelo: apunta el turno, ejecuta la tool con el mismo ejecutor
 * y la misma política que una llamada del agente, y publica el mismo ciclo `run.*`. Lo que se prueba
 * aquí es exactamente eso, con tools falsas que cuentan ejecuciones.
 */
import { assert, assertEquals } from "@std/assert"
import { type Component, Context } from "@stroma/core"
import {
  agentComponent,
  approvalComponent,
  type ApprovalService,
  type HarnessEvent,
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
): Promise<Context> {
  const ctx = Context.create()
  await installBase(ctx, { complete: () => Promise.resolve({ content: "unused" }) })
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
