/**
 * Modelo y catálogo en la cabecera de sesión (M2, D276).
 *
 * Fijan el criterio de M2: reabrir conserva el modelo grabado —no el default vigente— y el hash del
 * catálogo, y dos sesiones pueden correr modelos distintos en el mismo store.
 */
import { assert, assertEquals } from "@std/assert"
import { Context } from "../src/contracts.ts"
import {
  eventsComponent,
  type Llm,
  type ModelRef,
  modelService,
  modelsProvider,
  type ProviderContribution,
  SESSION_FORMAT_VERSION,
  sessionStoreComponent,
  toolsProvider,
} from "../mod.ts"
import "../src/contracts.ts"
import { MemorySessionFileSystem } from "./support/harness.ts"

const MODEL_A = { provider: "fake", model: "uno" } as const
const MODEL_B = { provider: "fake", model: "dos" } as const

/** Dialecto falso: responde el modelo con el que nació, que es lo que la prueba observa. */
function echoDialect(): ProviderContribution {
  const dialect = {
    id: "fake-chat",
    create: (context: { readonly ref: { readonly model: string } }): Llm => ({
      model: { name: context.ref.model },
      complete: () => Promise.resolve({ content: context.ref.model }),
    }),
  }
  return {
    id: "fake",
    routes: [{ id: "fake", dialect: "fake-chat" }],
    dialects: [dialect],
    catalog: {
      entries: [{ id: "uno" }, { id: "dos" }],
      hash: "catalog-hash-1",
      provenance: "fake@0.1.0",
    },
  }
}

const models = modelService({ providers: [echoDialect()], default: MODEL_A })

async function openStore(
  fileSystem: MemorySessionFileSystem,
  model: ModelRef = MODEL_A,
): Promise<Context> {
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  await ctx.use(modelsProvider(models)).await()
  await ctx.use(toolsProvider([])).await()
  await ctx.use(
    sessionStoreComponent({ directory: "sessions", fileSystem, model }),
  ).await()
  return ctx
}

function parse(content: string | undefined): readonly Record<string, unknown>[] {
  assert(content !== undefined)
  return content.trimEnd().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>)
}

Deno.test("sesiones: la cabecera graba modelo y hash de catálogo", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = await openStore(fileSystem)
  try {
    const session = await ctx.sessionStore.create()
    const header = parse(fileSystem.text(`sessions/${session.id}.jsonl`))[0]
    assertEquals(header, {
      type: "session",
      v: SESSION_FORMAT_VERSION,
      id: session.id,
      createdAt: session.createdAt,
      mode: "full",
      model: MODEL_A,
      catalog: "catalog-hash-1",
    })
    assertEquals(session.model, MODEL_A)
    assertEquals(session.catalog, "catalog-hash-1")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("sesiones: dos sesiones con modelos distintos y reabrir conserva cada ref", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const first = await openStore(fileSystem)
  assert(first !== undefined)
  const sessionA = await first.sessionStore.create()
  const sessionB = await first.sessionStore.create({ model: MODEL_B })
  await first.fiber.dispose()

  // El store nuevo arranca con otro default: reabrir no debe adoptarlo.
  const second = await openStore(fileSystem, MODEL_B)
  try {
    const restored = new Map(second.sessionStore.list().map((entry) => [entry.id, entry]))
    assertEquals(restored.size, 2)
    assertEquals(restored.get(sessionA.id)?.model, MODEL_A)
    assertEquals(restored.get(sessionB.id)?.model, MODEL_B)
    assertEquals(restored.get(sessionA.id)?.catalog, "catalog-hash-1")
    assertEquals(restored.get(sessionB.id)?.catalog, "catalog-hash-1")
    const reopenedA = await second.sessionStore.open(sessionA.id)
    const reopenedB = await second.sessionStore.open(sessionB.id)
    assertEquals(reopenedA?.model, MODEL_A)
    assertEquals(reopenedB?.model, MODEL_B)
    assertEquals(reopenedA?.session.messages(), [])
  } finally {
    await second.fiber.dispose()
  }
})

Deno.test("sesiones: la procedencia del turno sobrevive al .jsonl", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const first = await openStore(fileSystem)
  const session = await first.sessionStore.create()
  const turn = {
    model: MODEL_A,
    dialect: "fake-chat",
    provider: "OpenAI",
    serviceTier: "priority",
    cost: 0.0012,
    generationId: "gen-1",
  } as const
  await session.session.append({ role: "assistant", content: "hola", turn })
  await first.fiber.dispose()

  const second = await openStore(fileSystem)
  try {
    const reopened = await second.sessionStore.open(session.id)
    assertEquals(reopened?.session.messages(), [
      { role: "assistant", content: "hola", turn },
    ])
  } finally {
    await second.fiber.dispose()
  }
})
