/**
 * Pruebas de M6: vista de sesión y agrupación por workspace.
 *
 * Fijan la propiedad que hace útil la vista: el transporte lee historial, estado, aprobaciones
 * pendientes y la marca del stream **sin montar** la sesión y sin conocer la composición de su
 * árbol. La agrupación es una proyección de la cabecera v3, con «sin agrupar» como estado explícito.
 */
import { assert, assertEquals, assertThrows } from "@std/assert"
import { Context } from "../src/contracts.ts"
import {
  agentComponent,
  approvalComponent,
  type Llm,
  sessionStoreComponent,
  type SessionStoreOptions,
} from "../mod.ts"
import "../src/contracts.ts"
import {
  blockingLlm,
  installBase,
  installStorage,
  MemorySessionFileSystem,
  nextEvent,
  TEST_MODEL,
} from "./support/harness.ts"

async function openStore(
  fileSystem: MemorySessionFileSystem,
  options: Omit<SessionStoreOptions, "fileSystem"> = {},
): Promise<Context> {
  const ctx = Context.create()
  await installBase(ctx, {
    complete: () => Promise.resolve({ content: "unused" }),
  })
  await installStorage(ctx, fileSystem, { directory: "sessions", ...options })
  return ctx
}

Deno.test("la vista de una sesión cerrada sale del archivo y no la monta", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const first = await openStore(fileSystem, { workspace: "/project/uno" })
  let id: string
  let createdAt: string
  try {
    const session = await first.sessionStore.create()
    id = session.id
    createdAt = session.createdAt
    await session.session.append({ role: "user", content: "hola" })
    await session.session.append({ role: "assistant", content: "hey" })
  } finally {
    await first.fiber.dispose()
  }

  const second = await openStore(fileSystem, { workspace: "/project/otro" })
  try {
    const view = second.sessionStore.view(id)
    assert(view !== undefined)
    const { usage, ...rest } = view
    // El uso es una proyección (contexto + totales); su cálculo exacto se prueba en `tokens.test.ts`.
    assert(usage !== undefined && usage.contextTokens > 0)
    assertEquals(rest, {
      id,
      createdAt,
      workspace: "/project/uno",
      model: TEST_MODEL,
      mode: "full",
      status: "idle",
      messages: [
        { role: "user", content: "hola" },
        { role: "assistant", content: "hey" },
      ],
      lastSeq: 1, // `session.restored` del arranque
      approvals: [],
      approvalScopes: [],
      containment: { mode: "full", enforcement: "none", backend: "none" },
    })
    // Y la agrupación tampoco la materializa: listar no monta árboles.
    assertEquals(second.sessionStore.groups(), [{
      workspace: "/project/uno",
      sessions: [{
        id,
        createdAt,
        workspace: "/project/uno",
        model: TEST_MODEL,
        status: "idle",
      }],
    }])
    assertEquals(second.sessionStore.mounted(id), undefined)
    assertEquals(second.sessionStore.view("nope"), undefined)
  } finally {
    await second.fiber.dispose()
  }
})

Deno.test("la vista de una sesión montada expone la aprobación pendiente", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  const llm: Llm = {
    complete({ messages }) {
      const alreadyRan = messages.some((message) => message.role === "tool")
      return Promise.resolve(
        alreadyRan
          ? { content: "done" }
          : { content: "", toolCalls: [{ id: "call-1", name: "guarded", input: {} }] },
      )
    },
  }
  try {
    await installBase(ctx, llm)
    ctx.tools.register({
      name: "guarded",
      description: "Needs authorization",
      approval: () => ({ kind: "shell", summary: "Run guarded" }),
      execute: () => "ran",
    })
    await installStorage(ctx, fileSystem, {
      directory: "sessions",
      workspace: "/project/uno",
      composition: [
        approvalComponent({ createId: () => "approval-1", timeoutMs: 30_000 }),
        agentComponent(),
      ],
    })
    const session = await ctx.sessionStore.create()
    const requested = nextEvent(ctx, "approval.requested")
    const run = await ctx.runManager.start(session.id, "run it")
    const event = await requested
    assertEquals(event.type === "approval.requested" && event.request.id, "approval-1")

    const running = ctx.sessionStore.view(session.id)
    assertEquals(running?.status, "running")
    assertEquals(running?.approvals.map((approval) => approval.id), ["approval-1"])
    assertEquals(running?.approvals[0]?.kind, "shell")
    assertEquals(running?.approvalScopes, ["once"])
    // La vista dice en qué modo está la sesión montada; sin modo automático, pregunta.
    assertEquals(running?.approvalMode, "ask")
    // El assistant con la tool call ya está en el historial vivo; el resultado todavía no.
    assertEquals(running?.messages.map((message) => message.role), ["user", "assistant"])
    assertEquals(running?.messages[1]?.toolCalls?.map((call) => call.name), ["guarded"])
    assertEquals(running?.containment?.mode, "full")

    // El escape interno sigue siendo el servicio montado, pero el transporte ya no lo necesita.
    const approval = ctx.sessionStore.mounted(session.id)?.service("approval")
    assertEquals(approval?.resolve("approval-1", { outcome: "allowed" }), true)
    assertEquals(await run.done, { status: "completed", answer: "done" })

    const settled = ctx.sessionStore.view(session.id)
    assertEquals(settled?.status, "idle")
    assertEquals(settled?.approvals, [])
    assertEquals(settled?.messages.map((message) => message.role), [
      "user",
      "assistant",
      "tool",
      "assistant",
    ])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("la vista publica el modo automático de la sesión montada", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  try {
    await installBase(ctx, { complete: () => Promise.resolve({ content: "unused" }) })
    await installStorage(ctx, fileSystem, {
      directory: "sessions",
      composition: [approvalComponent({ auto: true }), agentComponent()],
    })
    const session = await ctx.sessionStore.create()
    // Sin tarjetas, el cliente tiene que poder decir por qué: la vista lo publica.
    assertEquals(ctx.sessionStore.view(session.id)?.approvalMode, "auto")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("la vista de una sesión cerrada publica el modo de autorización del store", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const first = await openStore(fileSystem, { approvalMode: "auto" })
  let id: string
  try {
    id = (await first.sessionStore.create()).id
  } finally {
    await first.fiber.dispose()
  }

  // Cerrada no hay servicio que leer: manda el dato de lanzamiento, que es el de la composición.
  const second = await openStore(fileSystem, { approvalMode: "auto" })
  try {
    assertEquals(second.sessionStore.mounted(id), undefined)
    assertEquals(second.sessionStore.view(id)?.approvalMode, "auto")
  } finally {
    await second.fiber.dispose()
  }
})

Deno.test("el store valida el modo de autorización que declara", () => {
  assertThrows(
    () =>
      sessionStoreComponent({
        fileSystem: new MemorySessionFileSystem(),
        approvalMode: "yolo" as never,
      }),
    TypeError,
    "approvalMode must be 'ask' or 'auto'",
  )
})

Deno.test("las sesiones se agrupan por workspace y «sin agrupar» va al final", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = await openStore(fileSystem)
  try {
    const ungrouped = await ctx.sessionStore.create()
    const b = await ctx.sessionStore.create({ workspace: "/project/b" })
    const a = await ctx.sessionStore.create({ workspace: "/project/a" })

    const groups = ctx.sessionStore.groups()
    assertEquals(groups.map((group) => group.workspace), ["/project/a", "/project/b", null])
    assertEquals(groups.map((group) => group.sessions.map((session) => session.id)), [
      [a.id],
      [b.id],
      [ungrouped.id],
    ])
    assertEquals(groups.every((group) => group.sessions.every((s) => s.status === "idle")), true)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("el estado del run viaja en el grupo y la vista no lo inventa", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  let markStarted!: () => void
  const started = new Promise<void>((resolve) => markStarted = resolve)
  try {
    await installBase(ctx, blockingLlm(markStarted))
    await installStorage(ctx, fileSystem, { directory: "sessions", workspace: "/project/uno" })
    const session = await ctx.sessionStore.create()
    const run = await ctx.runManager.start(session.id, "hold")
    await started

    assertEquals(
      ctx.sessionStore.groups()[0]?.sessions[0]?.status,
      "running",
    )
    assertEquals(ctx.sessionStore.view(session.id)?.status, "running")
    ctx.runManager.cancel(session.id)
    assertEquals(await run.done, { status: "cancelled" })
    assertEquals(ctx.sessionStore.view(session.id)?.status, "idle")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("una sesión v1 sin workspace ni modo usa los defaults del store", async () => {
  const fileSystem = new MemorySessionFileSystem()
  await fileSystem.appendTextFile(
    "sessions/sin-metadata.jsonl",
    `{"type":"session","v":1,"id":"sin-metadata","createdAt":"2026-10-01T00:00:00.000Z"}\n` +
      `{"type":"message","id":"e1","parentId":null,"message":{"role":"user","content":"hola"}}\n`,
  )
  const ctx = await openStore(fileSystem, { workspace: "/project/actual" })
  try {
    const view = ctx.sessionStore.view("sin-metadata")
    assertEquals(view?.workspace, undefined)
    assertEquals(view?.mode, "full")
    assertEquals(view?.messages, [{ role: "user", content: "hola" }])
    assertEquals(ctx.sessionStore.groups(), [{
      workspace: null,
      sessions: [{
        id: "sin-metadata",
        createdAt: "2026-10-01T00:00:00.000Z",
        status: "idle",
      }],
    }])
  } finally {
    await ctx.fiber.dispose()
  }
})
