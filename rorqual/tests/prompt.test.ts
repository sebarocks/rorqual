/**
 * Pruebas de M8, entrega E4.1: el prompt como servicio y estado durable del transcript.
 *
 * Fijan tres propiedades: el fold/render/diff es puro y determinista; el servicio confirma el prompt
 * en el `.jsonl` antes del input del usuario y de forma idempotente; y el store acepta el formato
 * nuevo (`system` con secciones, contextos con `source`) sin dejar de apartar lo ilegible.
 */
import { assert, assertEquals, assertRejects } from "@std/assert"
import { type Component, Context } from "../src/contracts.ts"
import {
  agentComponent,
  diffPromptSections,
  openAiCompatibleProvider,
  promptComponent,
  renderPrompt,
  renderPromptSection,
  renderSections,
  replayPrompt,
  SESSION_FORMAT_VERSION,
} from "../mod.ts"
import "../src/contracts.ts"
import { echoLlm, installBase, installStorage, MemorySessionFileSystem } from "./support/harness.ts"

/** Compone un `.jsonl` con los registros dados, terminado en salto de línea como el store. */
function log(...records: readonly Record<string, unknown>[]): string {
  return `${records.map((record) => JSON.stringify(record)).join("\n")}\n`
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

function parseLog(content: string): readonly Record<string, unknown>[] {
  return content.trimEnd().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>)
}

/** Store de sesiones sobre un filesystem en memoria, con la composición de prompt. */
async function openPromptStore(
  fileSystem: MemorySessionFileSystem,
  composition: readonly Component[],
): Promise<Context> {
  const ctx = Context.create()
  let entryId = 0
  await installBase(ctx, echoLlm())
  await installStorage(ctx, fileSystem, {
    composition,
    createEntryId: () => `e${++entryId}`,
  })
  return ctx
}

Deno.test("el fold del prompt aplica parches por nombre y conserva el orden", () => {
  const state = replayPrompt([
    {
      role: "system",
      content: "",
      sections: { identidad: "Eres un agente.", reglas: "<reglas>\nSé breve.\n</reglas>" },
    },
    {
      role: "system",
      content: "Prosa adicional",
      sections: { reglas: null, extra: "<extra>\nMás.\n</extra>" },
    },
    { role: "user", content: "hola" },
  ])

  assertEquals(state.content, "Prosa adicional")
  assertEquals(state.sections, [
    { name: "identidad", text: "Eres un agente." },
    { name: "extra", text: "<extra>\nMás.\n</extra>" },
  ])
  assertEquals(renderPrompt(state), "Prosa adicional\n\nEres un agente.\n\n<extra>\nMás.\n</extra>")
})

Deno.test("renderSections etiqueta por defecto y respeta tag false", () => {
  const rendered = renderSections([
    { name: "reglas", order: 2, text: "Sé breve." },
    { name: "preamble", order: 1, text: "Base.", tag: false },
  ])

  assertEquals(rendered, [
    { name: "preamble", order: 1, text: "Base." },
    { name: "reglas", order: 2, text: "<reglas>\nSé breve.\n</reglas>" },
  ])
  assertEquals(renderPromptSection({ name: "x", tag: false }, "texto"), "texto")
})

Deno.test("el diff es idempotente y retira con null", () => {
  const previous = [{ name: "a", text: "1" }, { name: "b", text: "2" }]
  assertEquals(diffPromptSections(previous, previous), undefined)
  assertEquals(
    diffPromptSections(previous, [{ name: "a", text: "1" }, { name: "c", text: "3" }]),
    { b: null, c: "3" },
  )
})

Deno.test("el prompt se confirma antes del input y no se duplica al repetir el run", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = await openPromptStore(fileSystem, [
    promptComponent({
      identity: "Eres un agente de prueba.",
      sections: [{ name: "extra", order: 10, text: "Regla extra" }],
    }),
    agentComponent(),
  ])
  try {
    const session = await ctx.sessionStore.create()
    await session.agent.run("hola")
    const first = parseLog(fileSystem.text(`sessions/${session.id}.jsonl`) ?? "")
    assertEquals(first[0]?.type, "session")
    assertEquals(first[1], {
      type: "message",
      id: "e1",
      parentId: null,
      message: {
        role: "system",
        content: "",
        sections: {
          identity: "Eres un agente de prueba.",
          extra: "<extra>\nRegla extra\n</extra>",
        },
      },
    })
    assertEquals((first[2] as { message: { role: string } }).message.role, "user")
    assertEquals(session.session.messages()[0]?.role, "system")

    await session.agent.run("otra")
    const second = parseLog(fileSystem.text(`sessions/${session.id}.jsonl`) ?? "")
    assertEquals(
      second.filter((record) =>
        (record as { message?: { role?: string } }).message?.role === "system"
      ).length,
      1,
    )
    assertEquals(
      second.filter((record) =>
        (record as { message?: { role?: string } }).message?.role === "user"
      ).length,
      2,
    )
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("una sección de un plugin se confirma y se retira al descargar su efecto", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = await openPromptStore(fileSystem, [
    promptComponent({ identity: "Base." }),
    agentComponent(),
  ])
  try {
    const session = await ctx.sessionStore.create()
    const prompt = session.service("prompt")
    assert(prompt !== undefined)

    const remove = prompt.section({ name: "extra", order: 900, text: "Regla extra" })
    await session.agent.run("uno")
    const withSection = parseLog(fileSystem.text(`sessions/${session.id}.jsonl`) ?? "")
    const patches = withSection.filter((record) =>
      (record as { message?: { role?: string } }).message?.role === "system"
    )
    assert(
      (patches.at(-1) as { message: { sections: Record<string, string | null> } }).message.sections
        .extra !== null,
    )

    remove()
    await session.agent.run("dos")
    const withRemoval = parseLog(fileSystem.text(`sessions/${session.id}.jsonl`) ?? "")
    const removals = withRemoval.filter((record) =>
      (record as { message?: { role?: string } }).message?.role === "system"
    )
    assertEquals(
      (removals.at(-1) as { message: { sections: Record<string, string | null> } }).message
        .sections,
      { extra: null },
    )
    assertEquals(prompt.snapshot().sections.map((section) => section.name), ["identity"])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("dos componentes no pueden registrar la misma sección", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = await openPromptStore(fileSystem, [promptComponent(), agentComponent()])
  try {
    const session = await ctx.sessionStore.create()
    const prompt = session.service("prompt")
    assert(prompt !== undefined)
    prompt.section({ name: "repetida", order: 1, text: "uno" })
    await assertRejects(
      () =>
        Promise.resolve().then(() => prompt.section({ name: "repetida", order: 2, text: "dos" })),
      Error,
      "Duplicate prompt section",
    )
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("un contexto durable se refresca y el contexto del modelo conserva el último", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = await openPromptStore(fileSystem, [
    promptComponent({ identity: "Base." }),
    agentComponent(),
  ])
  try {
    const session = await ctx.sessionStore.create()
    const prompt = session.service("prompt")
    assert(prompt !== undefined)
    let day = 1
    prompt.context({ name: "environment", order: 100, text: () => `day:${day}` })

    await session.agent.run("uno")
    day = 2
    await session.agent.run("dos")

    const records = parseLog(fileSystem.text(`sessions/${session.id}.jsonl`) ?? "")
    const contexts = records.filter((record) =>
      (record as { message?: { source?: string } }).message?.source === "environment"
    )
    assertEquals(contexts.length, 2)
    assertEquals(
      (contexts[0] as { message: { content: string } }).message.content,
      "day:1",
    )
    assertEquals(
      (contexts[1] as { message: { content: string } }).message.content,
      "day:2",
    )

    const context = session.session.context?.() ?? []
    const durable = context.filter((message) =>
      message.role === "user" && message.source === "environment"
    )
    assertEquals(durable.length, 1)
    assertEquals(durable[0]?.content, "day:2")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("el store acepta system con secciones y contextos con source", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const id = "prompt-ok"
  await fileSystem.appendTextFile(
    `sessions/${id}.jsonl`,
    log(
      header(id),
      {
        type: "message",
        id: "e1",
        parentId: null,
        message: { role: "system", content: "", sections: { identity: "Base." } },
      },
      {
        type: "message",
        id: "e2",
        parentId: "e1",
        message: { role: "user", content: "day:1", source: "environment" },
      },
      {
        type: "message",
        id: "e3",
        parentId: "e2",
        message: { role: "user", content: "hola" },
      },
    ),
  )
  const ctx = await openPromptStore(fileSystem, [promptComponent(), agentComponent()])
  try {
    assertEquals(ctx.sessionStore.list().map((session) => session.id), [id])
    assertEquals(ctx.sessionStore.quarantined(), [])
    assertEquals(ctx.sessionStore.history(id)?.map((message) => message.role), [
      "system",
      "user",
      "user",
    ])
    const session = await ctx.sessionStore.open(id)
    assert(session !== undefined)
    const context = session.session.context?.() ?? []
    assertEquals(context.map((message) => message.role), ["system", "user", "user"])
    await session.dispose()
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("el store aparta un system con secciones inválidas o un source en otro rol", async () => {
  for (
    const [name, message] of [
      ["sección inválida", { role: "system", content: "", sections: { "1mal": "x" } }],
      ["secciones en user", { role: "user", content: "hola", sections: { ok: "x" } }],
      ["usage en user", { role: "user", content: "hola", usage: { input: 1, output: 2 } }],
    ] as const
  ) {
    const fileSystem = new MemorySessionFileSystem()
    const id = "prompt-bad"
    await fileSystem.appendTextFile(
      `sessions/${id}.jsonl`,
      log(header(id), { type: "message", id: "e1", parentId: null, message }),
    )
    const ctx = await openPromptStore(fileSystem, [agentComponent()])
    try {
      assertEquals(ctx.sessionStore.list(), [], name)
      assertEquals(ctx.sessionStore.quarantined().length, 1, name)
    } finally {
      await ctx.fiber.dispose()
    }
  }
})

Deno.test("el proveedor colapsa los parches de prompt en un system cabeza", async () => {
  let body!: Record<string, unknown>
  const ctx = Context.create()
  const fetcher = (_input: string | URL | Request, init?: RequestInit) => {
    body = JSON.parse(String(init?.body))
    return Promise.resolve(
      new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    )
  }
  const fiber = ctx.use(openAiCompatibleProvider({
    apiKey: "test-key",
    model: "test-model",
    fetch: fetcher,
  }))
  await fiber.await()
  try {
    await ctx.llm.complete({
      messages: [
        { role: "system", content: "", sections: { identity: "Base." } },
        { role: "system", content: "", sections: { extra: "<extra>\nMás.\n</extra>" } },
        { role: "user", content: "hola" },
      ],
      tools: [],
    })
    assertEquals(body.messages, [
      { role: "system", content: "Base.\n\n<extra>\nMás.\n</extra>" },
      { role: "user", content: "hola" },
    ])
  } finally {
    await ctx.fiber.dispose()
  }
})
