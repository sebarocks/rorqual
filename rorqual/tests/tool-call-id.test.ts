/**
 * Pruebas del identificador de llamada en el seam de tools (M21.6).
 *
 * El agent loop conoce el `ToolCall` del proveedor; hasta ahora no lo pasaba, así que una
 * aprobación no podía decir **qué** llamada la pidió y un transporte lo deducía por orden. Esta
 * prueba fija que el id viaja por `ToolExecutionRequest` y llega a la solicitud de aprobación.
 */
import { assert, assertEquals } from "@std/assert"
import { Context } from "../src/contracts.ts"
import type { Component } from "../src/contracts.ts"
import {
  agentComponent,
  approvalComponent,
  type ApprovalService,
  eventsComponent,
  type HarnessEvent,
  type Llm,
  llmProvider,
  memorySessionProvider,
  type ToolApproval,
  type ToolDefinition,
  toolsProvider,
} from "../mod.ts"
import "../src/contracts.ts"
import { withTimeout } from "./support/harness.ts"

const approval: ToolApproval = { kind: "shell", summary: "run ls" }

/** Tool que pide autorización y devuelve lo que recibió. */
function guardedTool(calls: string[]): ToolDefinition {
  return {
    name: "run_command",
    description: "Ejecuta un comando permitido",
    approval: () => approval,
    execute: (input) => {
      calls.push(JSON.stringify(input))
      return { ok: true }
    },
  }
}

/** LLM que primero pide dos tools y luego contesta. */
function twoCallsLlm(): Llm {
  const steps = [
    {
      content: "",
      toolCalls: [
        { id: "call-a", name: "run_command", input: { command: "ls" } },
        { id: "call-b", name: "run_command", input: { command: "pwd" } },
      ],
    },
    { content: "listo" },
  ]
  let index = 0
  return { complete: () => Promise.resolve(steps[Math.min(index++, steps.length - 1)]) }
}

Deno.test("la aprobación lleva el id de la llamada que la pidió", async () => {
  const ctx = Context.create()
  const executed: string[] = []
  const requests: { toolCallId?: string; summary: string }[] = []
  await ctx.use(eventsComponent()).await()
  await ctx.use(llmProvider(twoCallsLlm())).await()
  // El registro necesita el bus y la sesión para despachar `tools.pre_execute`: sin ellos una tool
  // que declara aprobación falla cerrada y no hay ninguna solicitud que observar.
  await ctx.use(toolsProvider([guardedTool(executed)], {
    events: ctx.events,
    sessionId: "sesion-prueba",
  })).await()
  await ctx.use(memorySessionProvider()).await()
  // La política `ask` publica la solicitud; un observador la resuelve para no esperar el plazo.
  await ctx.use(approvalComponent()).await()
  // El servicio se captura en un componente que lo declara: leerlo desde fuera de una fiber no
  // está permitido, y el observador que resuelve corre dentro del despacho del bus.
  let service: ApprovalService | undefined
  const capture: Component = {
    inject: ["approval"],
    provide: [],
    apply: async function* (scope) {
      service = scope.approval
      yield () => undefined
    },
  }
  await ctx.use(capture).await()
  const resolved = new Promise<void>((done) => {
    let seen = 0
    ctx.events.subscribe((event: HarnessEvent) => {
      if (event.type !== "approval.requested") return
      requests.push({
        ...(event.request.toolCallId === undefined ? {} : { toolCallId: event.request.toolCallId }),
        summary: event.request.summary,
      })
      service?.resolve(event.request.id, { outcome: "allowed", scope: "once" })
      seen += 1
      if (seen === 2) done()
    })
  })
  try {
    await ctx.use(agentComponent()).await()
    await withTimeout(ctx.agent.run("lista dos cosas"))
    await withTimeout(resolved)
    assertEquals(requests.map((request) => request.toolCallId), ["call-a", "call-b"])
    assertEquals(executed.length, 2)
    // Y las dos llamadas se ejecutaron en orden, que es lo que hacía innecesario el id.
    assert(executed[0]?.includes("ls") === true)
    assert(executed[1]?.includes("pwd") === true)
  } finally {
    await ctx.fiber.dispose()
  }
})
