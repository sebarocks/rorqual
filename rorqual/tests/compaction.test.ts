/**
 * Pruebas de M9: compactación de contexto.
 *
 * Cubren el corte puro (frontera de turno, nunca un `tool`), el registro durable y la derivación del
 * contexto, el backend por defecto (manual y por umbral), los hooks de personalización y veto, el
 * fallo del resumen sin registro, la consolidación del resumen previo y las rutas HTTP.
 */
import { assert, assertEquals } from "@std/assert"
import { type Component, Context } from "../src/contracts.ts"
import {
  agentComponent,
  compactionComponent,
  type CompactionRequest,
  type CompactionService,
  type HarnessEvent,
  type Llm,
  promptComponent,
  renderSummaryRequest,
  selectCompactionCut,
  serializeConversation,
  SESSION_FORMAT_VERSION,
  type SessionEntryInfo,
  tokenMeterComponent,
  veto,
} from "../mod.ts"
import "../src/contracts.ts"
import {
  blockingLlm,
  createSession,
  echoLlm,
  installBase,
  installHttp,
  installStorage,
  MemorySessionFileSystem,
  readApi,
  TEST_TOKEN,
} from "./support/harness.ts"
import { api, jsonApi } from "./support/harness.ts"

function entry(
  id: string,
  parentId: string | null,
  message: SessionEntryInfo["message"],
): SessionEntryInfo {
  return { id, parentId, message }
}

function header(id: string): Record<string, unknown> {
  return {
    type: "session",
    v: SESSION_FORMAT_VERSION,
    id,
    createdAt: "2026-10-01T00:00:00.000Z",
    mode: "full",
  }
}

function log(...records: readonly Record<string, unknown>[]): string {
  return `${records.map((record) => JSON.stringify(record)).join("\n")}\n`
}

function parseLog(content: string): readonly Record<string, unknown>[] {
  return content.trimEnd().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>)
}

function harnessComposition(input: {
  readonly keepRecentTokens?: number
  readonly contextWindowTokens?: number
  readonly summarizer?: (input: { previousSummary?: string }) => Promise<{ summary: string }>
  readonly extra?: readonly Component[]
}): readonly Component[] {
  return [
    promptComponent({ identity: "Base." }),
    tokenMeterComponent(
      input.contextWindowTokens === undefined
        ? {}
        : { contextWindowTokens: input.contextWindowTokens },
    ),
    compactionComponent({
      ...(input.keepRecentTokens === undefined ? {} : { keepRecentTokens: input.keepRecentTokens }),
      ...(input.summarizer === undefined ? {} : {
        summarizer: (request) =>
          input.summarizer?.({
            ...(request.previousSummary === undefined
              ? {}
              : { previousSummary: request.previousSummary }),
          }) ?? Promise.resolve({ summary: "resumen" }),
      }),
    }),
    ...input.extra ?? [],
    agentComponent(),
  ]
}

async function openHarness(
  fileSystem: MemorySessionFileSystem,
  composition: readonly Component[],
  llm: Llm = echoLlm(),
): Promise<Context> {
  const ctx = Context.create()
  await installBase(ctx, llm)
  await installStorage(ctx, fileSystem, { composition })
  return ctx
}

Deno.test("el corte conserva tokens recientes y cae en una frontera de turno", () => {
  const path = [
    entry("e1", null, { role: "user", content: "uno" }),
    entry("e2", "e1", { role: "assistant", content: "a" }),
    entry("e3", "e2", { role: "user", content: "dos" }),
    entry("e4", "e3", { role: "assistant", content: "b" }),
    entry("e5", "e4", { role: "user", content: "tres" }),
    entry("e6", "e5", { role: "assistant", content: "c" }),
  ]
  const cut = selectCompactionCut(path, 1)
  assert(cut !== undefined)
  assertEquals(cut.firstKeptEntryId, "e5")
  assertEquals(cut.messagesToSummarize.length, 4)
  assertEquals(cut.messagesToSummarize.at(-1)?.content, "b")
})

Deno.test("el corte nunca deja un resultado de tool sin su llamada", () => {
  const path = [
    entry("e1", null, { role: "user", content: "uno" }),
    entry("e2", "e1", {
      role: "assistant",
      content: "",
      toolCalls: [{ id: "c1", name: "t", input: {} }],
    }),
    entry("e3", "e2", { role: "tool", name: "t", toolCallId: "c1", content: "resultado" }),
    entry("e4", "e3", { role: "user", content: "dos" }),
    entry("e5", "e4", { role: "assistant", content: "b" }),
  ]
  const cut = selectCompactionCut(path, 1)
  assert(cut !== undefined)
  assertEquals(cut.firstKeptEntryId, "e4")
  assertEquals(cut.messagesToSummarize.map((message) => message.role), [
    "user",
    "assistant",
    "tool",
  ])
})

Deno.test("un turno único no se compacta", () => {
  const path = [
    entry("e1", null, { role: "user", content: "uno" }),
    entry("e2", "e1", { role: "assistant", content: "a" }),
  ]
  assertEquals(selectCompactionCut(path, 1), undefined)
})

Deno.test("la serialización recorta tool results y la petición lleva el resumen previo", () => {
  const serialized = serializeConversation([
    { role: "user", content: "hola" },
    { role: "assistant", content: "", toolCalls: [{ id: "c", name: "read", input: { p: "x" } }] },
    { role: "tool", name: "read", toolCallId: "c", content: "x".repeat(3000) },
  ])
  assert(serialized.includes("[user]\nhola"))
  assert(serialized.includes("[assistant]\n[tool call: read]"))
  assert(serialized.includes("… (truncated)"))

  const request = renderSummaryRequest({
    messages: [{ role: "user", content: "hola" }],
    previousSummary: "resumen anterior",
    instructions: "sé breve",
  })
  assert(request.includes("## Goal"))
  assert(request.includes("<previous-summary>\nresumen anterior"))
  assert(request.includes("sé breve"))
  assert(request.includes("<conversation>"))
})

Deno.test("el store deriva el contexto desde la última compactación y el fork la hereda", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const id = "compact-ok"
  await fileSystem.appendTextFile(
    `sessions/${id}.jsonl`,
    log(
      header(id),
      { type: "message", id: "e1", parentId: null, message: { role: "user", content: "uno" } },
      { type: "message", id: "e2", parentId: "e1", message: { role: "assistant", content: "a" } },
      { type: "message", id: "e3", parentId: "e2", message: { role: "user", content: "dos" } },
      { type: "message", id: "e4", parentId: "e3", message: { role: "assistant", content: "b" } },
      {
        type: "compaction",
        id: "e5",
        parentId: "e4",
        summary: "resumen",
        firstKeptEntryId: "e3",
        tokensBefore: 8,
      },
    ),
  )
  const ctx = await openHarness(fileSystem, [agentComponent()])
  try {
    const view = ctx.sessionStore.view(id)
    assert(view?.compaction !== undefined)
    assertEquals(view.compaction.summary, "resumen")
    assertEquals(view.compaction.firstKeptEntryId, "e3")

    const session = await ctx.sessionStore.open(id)
    assert(session !== undefined)
    assertEquals(session.session.compaction?.()?.summary, "resumen")
    const context = session.session.context?.() ?? []
    assertEquals(context[0]?.source, "compaction")
    assert(context[0]?.content.includes("resumen"))
    assertEquals(context.slice(1).map((message) => message.content), ["dos", "b"])
    // El historial completo se conserva: la compactación no borra el log.
    assertEquals(session.session.messages().length, 4)
    assertEquals(session.entries().some((entry) => entry.compaction !== undefined), true)

    const forked = await ctx.sessionStore.fork(id)
    assertEquals(forked.session.compaction?.()?.summary, "resumen")
    const forkedContext = forked.session.context?.() ?? []
    assertEquals(forkedContext[0]?.source, "compaction")
    assertEquals(forkedContext.slice(1).map((message) => message.content), ["dos", "b"])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("un corte de compactación inválido aparta la sesión", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const id = "compact-bad"
  await fileSystem.appendTextFile(
    `sessions/${id}.jsonl`,
    log(
      header(id),
      { type: "message", id: "e1", parentId: null, message: { role: "user", content: "uno" } },
      {
        type: "compaction",
        id: "e2",
        parentId: "e1",
        summary: "resumen",
        firstKeptEntryId: "no-existe",
        tokensBefore: 3,
      },
    ),
  )
  const ctx = await openHarness(fileSystem, [agentComponent()])
  try {
    assertEquals(ctx.sessionStore.list(), [])
    assertEquals(ctx.sessionStore.quarantined().length, 1)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("/compact manual resume, persiste y el contexto siguiente usa el resumen", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = await openHarness(
    fileSystem,
    harnessComposition({
      keepRecentTokens: 1,
      summarizer: (input) =>
        Promise.resolve({
          summary: `resumen ${input.previousSummary === undefined ? "uno" : "dos"}`,
        }),
    }),
  )
  try {
    const session = await ctx.sessionStore.create()
    await session.agent.run("uno")
    await session.agent.run("dos")
    const compaction = session.service("compaction")
    assert(compaction !== undefined)
    const outcome = await compaction.compact()
    assertEquals(outcome.status, "completed")
    assertEquals(session.session.compaction?.()?.summary, "resumen uno")

    const context = session.session.context?.() ?? []
    assertEquals(context[0]?.role, "system")
    assertEquals(context[1]?.source, "compaction")
    assert(context[1]?.content.includes("resumen uno"))
    assert(!context.some((message) => message.content === "uno"))
    assert(session.session.messages().some((message) => message.content === "uno"))

    const view = ctx.sessionStore.view(session.id)
    assertEquals(view?.compaction?.summary, "resumen uno")
    const records = parseLog(fileSystem.text(`sessions/${session.id}.jsonl`) ?? "")
    assertEquals(records.filter((record) => record.type === "compaction").length, 1)
    assertEquals(compaction.status().compaction?.summary, "resumen uno")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("el umbral compacta entre turnos y publica session.compacted", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = await openHarness(
    fileSystem,
    harnessComposition({
      contextWindowTokens: 6,
      keepRecentTokens: 1,
      summarizer: () => Promise.resolve({ summary: "umbral" }),
    }),
  )
  const events: HarnessEvent[] = []
  ctx.events.subscribe((event) => events.push(event))
  try {
    const session = await ctx.sessionStore.create()
    await session.agent.run("uno")
    assertEquals(ctx.sessionStore.view(session.id)?.compaction, undefined)
    await session.agent.run("dos")
    assertEquals(session.session.compaction?.()?.summary, "umbral")
    assertEquals(events.some((event) => event.type === "session.compacted"), true)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("un observador puede vetar la compactación", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const vetoHook: Component = {
    inject: ["events"],
    provide: [],
    apply: async function* (ctx) {
      yield ctx.events.on("context.before_compact", () => veto("no compactar"))
    },
  }
  const ctx = await openHarness(
    fileSystem,
    harnessComposition({ keepRecentTokens: 1, extra: [vetoHook] }),
  )
  try {
    const session = await ctx.sessionStore.create()
    await session.agent.run("uno")
    await session.agent.run("dos")
    const outcome = await (session.service("compaction") as CompactionService).compact()
    assertEquals(outcome.status, "skipped")
    assertEquals(outcome.reason, "no compactar")
    assertEquals(session.session.compaction?.(), undefined)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("un observador puede reemplazar el resumen conservando el corte propuesto", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const replaceHook: Component = {
    inject: ["events"],
    provide: [],
    apply: async function* (ctx) {
      yield ctx.events.on("context.before_compact", (request: CompactionRequest) => ({
        ...request,
        result: { summary: "resumen propio" },
      }))
    },
  }
  const ctx = await openHarness(
    fileSystem,
    harnessComposition({ keepRecentTokens: 1, extra: [replaceHook] }),
  )
  try {
    const session = await ctx.sessionStore.create()
    await session.agent.run("uno")
    await session.agent.run("dos")
    const outcome = await (session.service("compaction") as CompactionService).compact()
    assertEquals(outcome.status, "completed")
    assertEquals(session.session.compaction?.()?.summary, "resumen propio")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("un resumen fallido no escribe registro y el run continúa", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = await openHarness(
    fileSystem,
    harnessComposition({
      keepRecentTokens: 1,
      summarizer: () => Promise.reject(new Error("boom")),
    }),
  )
  try {
    const session = await ctx.sessionStore.create()
    await session.agent.run("uno")
    await session.agent.run("dos")
    const outcome = await (session.service("compaction") as CompactionService).compact()
    assertEquals(outcome.status, "failed")
    assert(outcome.reason?.includes("boom"))
    assertEquals(session.session.compaction?.(), undefined)
    assertEquals(await session.agent.run("tres"), "answer:tres")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("una segunda compactación recibe el resumen previo", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const seen: Array<string | undefined> = []
  const ctx = await openHarness(
    fileSystem,
    harnessComposition({
      keepRecentTokens: 1,
      summarizer: (input) => {
        seen.push(input.previousSummary)
        return Promise.resolve({
          summary: input.previousSummary === undefined ? "primero" : "segundo",
        })
      },
    }),
  )
  try {
    const session = await ctx.sessionStore.create()
    await session.agent.run("uno")
    await session.agent.run("dos")
    await (session.service("compaction") as CompactionService).compact()
    await session.agent.run("tres")
    await (session.service("compaction") as CompactionService).compact()
    assertEquals(seen, [undefined, "primero"])
    assertEquals(session.session.compaction?.()?.summary, "segundo")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("POST /sessions/:id/compact responde el desenlace y rechaza una sesión en ejecución", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  await installBase(ctx, blockingLlm(() => {}))
  await installStorage(ctx, fileSystem, {
    composition: harnessComposition({ keepRecentTokens: 1 }),
  })
  await installHttp(ctx)
  try {
    const created = await createSession(ctx)
    // Una sesión sin ejecución responde 200 aunque no haya nada que compactar.
    const idle = await readApi(
      ctx,
      api(`/sessions/${created.id}/compact`, { method: "POST" }, TEST_TOKEN),
    )
    assertEquals(idle.status, 200)
    assertEquals((await idle.json() as { status: string }).status, "skipped")

    // Con un run vivo, compactar es conflicto: el contexto a medias no se corta.
    await readApi(
      ctx,
      jsonApi(`/sessions/${created.id}/messages`, "POST", { message: "hola" }, TEST_TOKEN),
    )
    assertEquals(ctx.sessionRuns.status(created.id), "running")
    const busy = await readApi(
      ctx,
      api(`/sessions/${created.id}/compact`, { method: "POST" }, TEST_TOKEN),
    )
    assertEquals(busy.status, 409)
    await readApi(ctx, api(`/sessions/${created.id}/cancel`, { method: "POST" }, TEST_TOKEN))
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("selectCompactionCut solo resume lo posterior a la última compactación y evita cortes no-op", () => {
  const compactedPath: SessionEntryInfo[] = [
    entry("e1", null, { role: "user", content: "uno" }),
    entry("e2", "e1", { role: "assistant", content: "respuesta uno" }),
    entry("e3", "e2", { role: "user", content: "dos" }),
    entry("e4", "e3", { role: "assistant", content: "respuesta dos" }),
    {
      id: "e5",
      parentId: "e4",
      compaction: { summary: "resumen uno", firstKeptEntryId: "e3", tokensBefore: 10 },
    },
    entry("e6", "e5", { role: "user", content: "tres" }),
    entry("e7", "e6", { role: "assistant", content: "respuesta tres" }),
  ]
  const cut = selectCompactionCut(compactedPath, 1)
  assert(cut !== undefined)
  assertEquals(cut.firstKeptEntryId, "e6")
  // No debe volver a incluir e1 ni e2, que ya fueron resumidos en e5.
  assertEquals(cut.messagesToSummarize.map((message) => message.content), ["dos", "respuesta dos"])

  // Sin nuevos turnos tras la compactación, no hay corte útil que avance.
  const noNewTurns = compactedPath.slice(0, 5)
  assertEquals(selectCompactionCut(noNewTurns, 1), undefined)
})

Deno.test("el corte puede partir un turno largo con tool calls en una frontera assistant sin huérfanos", () => {
  const longSingleTurn: SessionEntryInfo[] = [
    entry("e1", null, { role: "user", content: "analiza todo el proyecto" }),
    entry("e2", "e1", {
      role: "assistant",
      content: "",
      toolCalls: [{ id: "c1", name: "read_file", input: { path: "a.ts" } }],
    }),
    entry("e3", "e2", {
      role: "tool",
      name: "read_file",
      toolCallId: "c1",
      content: "a".repeat(200),
    }),
    entry("e4", "e3", {
      role: "assistant",
      content: "",
      toolCalls: [
        { id: "c2", name: "read_file", input: { path: "b.ts" } },
        { id: "c3", name: "read_file", input: { path: "c.ts" } },
      ],
    }),
    entry("e5", "e4", {
      role: "tool",
      name: "read_file",
      toolCallId: "c2",
      content: "b".repeat(200),
    }),
    entry("e6", "e5", {
      role: "tool",
      name: "read_file",
      toolCallId: "c3",
      content: "c".repeat(200),
    }),
  ]
  // El presupuesto de 60 tokens cae en e6 (tool); debe retroceder a e4 (assistant) para mantener
  // juntos c2 y c3 con su llamada y resumir e1..e3.
  const cut = selectCompactionCut(longSingleTurn, 60)
  assert(cut !== undefined)
  assertEquals(cut.firstKeptEntryId, "e4")
  assertEquals(cut.messagesToSummarize.map((message) => message.role), [
    "user",
    "assistant",
    "tool",
  ])

  // También si hay un turno previo corto y un turno final muy largo, corta dentro del turno final.
  const oversizedFinalTurn: SessionEntryInfo[] = [
    entry("p1", null, { role: "user", content: "hola" }),
    entry("p2", "p1", { role: "assistant", content: "ok" }),
    { ...longSingleTurn[0], parentId: "p2" },
    ...longSingleTurn.slice(1),
  ]
  const finalCut = selectCompactionCut(oversizedFinalTurn, 60)
  assert(finalCut !== undefined)
  assertEquals(finalCut.firstKeptEntryId, "e4")

  // Una segunda compactación sobre el mismo turno largo (empezando en un corte `assistant` previo)
  // avanza al siguiente `assistant` y solo resume lo posterior al corte anterior.
  const continuedAfterAssistantCut: SessionEntryInfo[] = [
    ...longSingleTurn,
    {
      id: "c-mid",
      parentId: "e6",
      compaction: { summary: "mitad", firstKeptEntryId: "e4", tokensBefore: 200 },
    },
    entry("e7", "c-mid", {
      role: "assistant",
      content: "",
      toolCalls: [{ id: "c4", name: "read_file", input: { path: "d.ts" } }],
    }),
    entry("e8", "e7", {
      role: "tool",
      name: "read_file",
      toolCallId: "c4",
      content: "d".repeat(200),
    }),
  ]
  const secondCut = selectCompactionCut(continuedAfterAssistantCut, 60)
  assert(secondCut !== undefined)
  assertEquals(secondCut.firstKeptEntryId, "e7")
  assertEquals(secondCut.messagesToSummarize.map((message) => message.role), [
    "assistant",
    "tool",
    "tool",
  ])
})

Deno.test("la serialización recorta tool inputs y renderSummaryRequest acota maxChars", () => {
  const serialized = serializeConversation([
    { role: "user", content: "u".repeat(20_000) },
    {
      role: "assistant",
      content: "a".repeat(20_000),
      toolCalls: [{ id: "c1", name: "write_file", input: { content: "w".repeat(10_000) } }],
    },
  ])
  assert(serialized.length < 38_000)
  assert(serialized.includes("… (truncated)"))

  const bounded = renderSummaryRequest({
    messages: [
      { role: "user", content: `INICIO ${"x".repeat(5_000)}` },
      { role: "assistant", content: "m".repeat(5_000) },
      { role: "user", content: `${"y".repeat(5_000)} FINAL` },
    ],
    maxChars: 3_000,
  })
  assert(bounded.length <= 3_000)
  assert(bounded.includes("INICIO"))
  assert(bounded.includes("FINAL"))
})

Deno.test("defaultSummarizer acota el cuerpo de resumen según la ventana del modelo", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const summaryPrompts: string[] = []
  let calls = 0
  const llm: Llm = {
    model: { name: "test-model", contextWindow: 4_000 },
    complete(request) {
      calls += 1
      const last = request.messages.at(-1)?.content ?? ""
      if (last.includes("<conversation>")) {
        summaryPrompts.push(last)
        return Promise.resolve({ content: "resumen acotado" })
      }
      return Promise.resolve({ content: `ok-${calls}` })
    },
  }
  const ctx = await openHarness(
    fileSystem,
    [
      promptComponent({ identity: "Base." }),
      tokenMeterComponent(),
      compactionComponent({ enabled: false, reserveTokens: 1_000, keepRecentTokens: 10 }),
      agentComponent(),
    ],
    llm,
  )
  try {
    const session = await ctx.sessionStore.create()
    await session.agent.run("x".repeat(15_000))
    await session.agent.run("y".repeat(15_000))
    const outcome = await (session.service("compaction") as CompactionService).compact()
    assertEquals(outcome.status, "completed")
    assertEquals(summaryPrompts.length, 1)
    assert(summaryPrompts[0]!.length <= 5_000)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("una segunda compactación en sesión solo envía al sumarizador los mensajes nuevos", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const batches: Array<readonly string[]> = []
  const ctx = await openHarness(
    fileSystem,
    [
      promptComponent({ identity: "Base." }),
      tokenMeterComponent(),
      compactionComponent({
        keepRecentTokens: 1,
        summarizer: (input) => {
          batches.push(input.messages.map((message) => message.content))
          return Promise.resolve({
            summary: input.previousSummary === undefined ? "primero" : "segundo",
          })
        },
      }),
      agentComponent(),
    ],
  )
  try {
    const session = await ctx.sessionStore.create()
    await session.agent.run("uno")
    await session.agent.run("dos")
    const compaction = session.service("compaction") as CompactionService
    assertEquals((await compaction.compact()).status, "completed")
    // Sin cambios nuevos, volver a compactar se omite en vez de repetir el mismo corte.
    assertEquals((await compaction.compact()).status, "skipped")
    await session.agent.run("tres")
    assertEquals((await compaction.compact()).status, "completed")
    assertEquals(batches, [
      ["uno", "answer:uno"],
      ["dos", "answer:dos"],
    ])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("tras compactar, el medidor y la vista descartan el usage previo de los mensajes conservados", async () => {
  const fileSystem = new MemorySessionFileSystem()
  let step = 0
  const llm: Llm = {
    model: { name: "test-model", contextWindow: 1_048_576 },
    complete() {
      step += 1
      if (step === 1) {
        return Promise.resolve({ content: "r1", usage: { input: 500_000, output: 500 } })
      }
      if (step === 2) {
        return Promise.resolve({ content: "r2", usage: { input: 950_000, output: 1_000 } })
      }
      return Promise.resolve({ content: "r3", usage: { input: 2_000, output: 100 } })
    },
  }
  const ctx = await openHarness(
    fileSystem,
    harnessComposition({
      keepRecentTokens: 1,
      summarizer: () => Promise.resolve({ summary: "resumen compacto" }),
    }),
    llm,
  )
  try {
    const session = await ctx.sessionStore.create()
    await session.agent.run("uno")
    await session.agent.run("dos")
    const meter = session.service("tokenMeter")
    assert(meter !== undefined)
    assert(meter.measure().contextTokens >= 951_000)

    const compaction = session.service("compaction") as CompactionService
    const outcome = await compaction.compact()
    assertEquals(outcome.status, "completed")

    // El mensaje `assistant` de "dos" se conservó, pero su `usage` de 950k era pre-compactación:
    // tras compactar, el contexto medido debe reflejar el tamaño real reducido, no 951k.
    const after = meter.measure()
    assertEquals(after.lastUsage, undefined)
    assert(after.contextTokens < 1_000)
    // Los totales acumulados del historial completo siguen intactos.
    assertEquals(meter.totals(), { input: 1_450_000, output: 1_500 })

    const view = ctx.sessionStore.view(session.id)
    assert(view?.usage !== undefined)
    assert(view.usage.contextTokens < 1_000)
    assertEquals(view.usage.inputTokens, 1_450_000)
    assertEquals(view.usage.outputTokens, 1_500)

    // El siguiente turno con `usage` fresco vuelve a anclar `lastUsage`.
    await session.agent.run("tres")
    const next = meter.measure()
    assertEquals(next.lastUsage, { input: 2_000, output: 100 })
    assertEquals(next.contextTokens, 2_100)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("el umbral compacta dentro de un único turno largo con tool calls", async () => {
  const fileSystem = new MemorySessionFileSystem()
  let step = 0
  let summaryCalls = 0
  const llm: Llm = {
    model: { name: "test-model", contextWindow: 150 },
    complete(request) {
      step += 1
      if (step === 1) {
        return Promise.resolve({
          content: "",
          toolCalls: [{ id: "c1", name: "echo_tool", input: { n: 1 } }],
        })
      }
      if (step === 2) {
        return Promise.resolve({
          content: "",
          toolCalls: [{ id: "c2", name: "echo_tool", input: { n: 2 } }],
        })
      }
      // En el paso 3 la compactación automática ya debió haber reducido el contexto.
      assert(request.messages.some((message) => message.source === "compaction"))
      return Promise.resolve({ content: "listo" })
    },
  }
  const echoToolComponent: Component = {
    inject: ["tools"],
    provide: [],
    apply: async function* (ctx) {
      yield ctx.tools.register({
        name: "echo_tool",
        description: "Devuelve un bloque de relleno.",
        execute: (input) => Promise.resolve(`bloque-${JSON.stringify(input)}-${"z".repeat(400)}`),
      })
    },
  }
  const ctx = await openHarness(
    fileSystem,
    [
      promptComponent({ identity: "Base." }),
      echoToolComponent,
      tokenMeterComponent(),
      compactionComponent({
        reserveTokens: 50,
        keepRecentTokens: 40,
        summarizer: () => {
          summaryCalls += 1
          return Promise.resolve({ summary: "resumen del turno largo" })
        },
      }),
      agentComponent(),
    ],
    llm,
  )
  try {
    const session = await ctx.sessionStore.create()
    const output = await session.agent.run("haz varias lecturas")
    assertEquals(output, "listo")
    assertEquals(summaryCalls, 1)
    assertEquals(session.session.compaction?.()?.summary, "resumen del turno largo")
  } finally {
    await ctx.fiber.dispose()
  }
})
