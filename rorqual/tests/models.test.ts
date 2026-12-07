/**
 * Kernel de proveedores (M0a): refs, registros, catálogo y proyección de la metadata.
 *
 * El dialecto y el catálogo de estas pruebas son **falsos a propósito**: el kernel no debe conocer
 * ningún proveedor real. El dialecto falso imita la regla de variantes de OpenRouter sin que el
 * kernel la sepa, y con eso se comprueba que la resolución solo compone lo que el plugin declara.
 */
import { assertEquals, assertThrows } from "@std/assert"
import { Context } from "../src/contracts.ts"
import {
  boundLlm,
  formatModelRef,
  type Llm,
  llmRegistriesComponent,
  type LlmRequest,
  type ModelRef,
  modelsComponent,
  modelService,
  modelsProvider,
  parseModelRef,
  providerComponent,
  type ProviderContribution,
  staticModels,
} from "../mod.ts"
import "../src/contracts.ts"
import type { HarnessError } from "../src/errors.ts"

const REF = { provider: "fake", model: "modelo:free:nitro" } as const

/** Dialecto falso: devuelve lo que la ref pide y deja ver qué metadata recibió. */
function fakeDialect(
  seen: { ref?: ModelRef; contextWindow?: number } = {},
): ProviderContribution["dialects"] {
  return [{
    id: "fake-chat",
    create(context) {
      seen.ref = context.ref
      seen.contextWindow = context.info.contextWindow
      return {
        complete: () =>
          Promise.resolve({ content: `ok:${context.info.catalogId ?? context.ref.model}` }),
      }
    },
  }]
}

/**
 * Regla de variantes del plugin falso, copiada de la que tendrá `providers/openrouter` (D269).
 *
 * Las de catálogo —`:free`, `:batch`, `:thinking`, `:extended`— son entradas propias; las de ruteo
 * —`:nitro`, `:floor`, `:exacto`, `:online`— no están en el catálogo y se descartan para resolver
 * metadata. El kernel no aplica esta regla: la aporta el plugin.
 */
const ROUTING = new Set(["nitro", "floor", "exacto", "online"])

function catalogIdFor(model: string): string {
  const parts = model.split(":")
  const kept = parts.filter((part, index) => index === 0 || !ROUTING.has(part))
  return kept.join(":")
}

const provider: ProviderContribution = {
  id: "fake",
  routes: [{ id: "fake", dialect: "fake-chat" }],
  dialects: fakeDialect(),
  catalog: {
    entryFor: catalogIdFor,
    entries: [
      { id: "modelo", contextWindow: 2_000 },
      {
        id: "modelo:free",
        contextWindow: 1_000,
        maxOutput: 100,
        endpoints: ["chat"],
        provenance: { contextWindow: "fake", maxOutput: "fake" },
      },
    ],
  },
}

Deno.test("refs: la forma corta parte por el primer dos puntos y conserva el modelo exacto", () => {
  assertEquals(parseModelRef("fake:modelo:free:nitro"), {
    provider: "fake",
    model: "modelo:free:nitro",
  })
  assertEquals(parseModelRef("openrouter:openai/gpt-5.2:nitro:exacto"), {
    provider: "openrouter",
    model: "openai/gpt-5.2:nitro:exacto",
  })
  assertEquals(formatModelRef(REF), "fake:modelo:free:nitro")
})

Deno.test("refs: una forma inválida falla con invalid_input", () => {
  for (const text of ["", "fake", ":modelo", "fake:", "Fake:modelo", "1fake:modelo"]) {
    const error = assertThrows(() => parseModelRef(text))
    assertEquals((error as HarnessError).code, "invalid_input", text)
  }
})

Deno.test("models: la metadata de una variante de ruteo sale de la entrada de catálogo correcta", async () => {
  const seen: { ref?: ModelRef; contextWindow?: number } = {}
  const contribution: ProviderContribution = { ...provider, dialects: fakeDialect(seen) }
  const models = modelService({ default: REF, providers: [contribution] })

  assertEquals(models.default, REF)
  const { llm, info } = models.resolve(REF)

  assertEquals(info.ref, REF)
  assertEquals(info.catalogId, "modelo:free")
  assertEquals(info.contextWindow, 1_000)
  assertEquals(info.maxOutput, 100)
  assertEquals(info.endpoints, ["chat"])
  assertEquals(info.provenance, { contextWindow: "fake", maxOutput: "fake" })

  // El dialecto recibe la metadata ya resuelta, no el string crudo.
  assertEquals(seen.ref, REF)
  assertEquals(seen.contextWindow, 1_000)

  // `llm.model` es la proyección de `ModelInfo` (D277): nombre exacto y ventana.
  assertEquals(llm.model, { name: "modelo:free:nitro", contextWindow: 1_000 })
  assertEquals((await llm.complete({ messages: [], tools: [] })).content, "ok:modelo:free")
})

Deno.test("models: catálogo navegable, y sin variante de catálogo gana la entrada base", () => {
  const models = modelService({ providers: [provider] })
  assertEquals(
    models.catalog().map((entry) => entry.catalogId),
    ["modelo", "modelo:free"],
  )
  const base = models.resolve({ provider: "fake", model: "modelo:nitro" })
  assertEquals(base.info.catalogId, "modelo")
  assertEquals(base.info.contextWindow, 2_000)
})

Deno.test("models: enrich completa un snapshot viejo sin agregar ids ni pisar lo descubierto", () => {
  const enriched: ProviderContribution = {
    ...provider,
    catalog: {
      ...provider.catalog,
      entries: [],
      // La tabla del plugin aprendió la fila después del `connect`: el snapshot solo trae el id y
      // la salida máxima que el listado declaró.
      enrich: (entry) =>
        entry.id === "modelo:free"
          ? {
            ...entry,
            contextWindow: 1_000,
            endpoints: ["responses", "chat"],
            params: { "chat.tools": false },
            provenance: { contextWindow: "fake", endpoints: "fake" },
          }
          : entry,
    },
  }
  const models = modelService({
    providers: [enriched],
    snapshots: [{
      provider: "fake",
      route: "fake",
      fetchedAt: "2026-01-01T00:00:00.000Z",
      hash: "snapshot-viejo",
      entries: [{ id: "modelo:free", maxOutput: 100 }],
    }],
  })
  const { info } = models.resolve({ provider: "fake", model: "modelo:free" })
  assertEquals(info.contextWindow, 1_000)
  // Lo descubierto gana: la salida del listado no se pisa con la tabla.
  assertEquals(info.maxOutput, 100)
  assertEquals(info.endpoints, ["responses", "chat"])
  assertEquals(info.params, { "chat.tools": false })
  assertEquals(info.provenance, { contextWindow: "fake", endpoints: "fake" })
  // El catálogo navegable aplica la misma regla y no agrega las entradas que el plugin declara.
  assertEquals(models.catalog().map((entry) => entry.ref.model), ["modelo:free"])
  const unknown = assertThrows(() => models.resolve({ provider: "fake", model: "modelo" }))
  assertEquals((unknown as HarnessError).code, "unknown_model")
})

Deno.test("models: proveedor, modelo y dialecto inexistentes fallan cerrado nombrando la ref", () => {
  const models = modelService({ providers: [provider] })

  const unknownProvider = assertThrows(() => models.resolve({ provider: "otro", model: "modelo" }))
  assertEquals((unknownProvider as HarnessError).code, "unknown_provider")
  assertEquals((unknownProvider as HarnessError).message.includes("otro:modelo"), true)

  const unknownModel = assertThrows(() => models.resolve({ provider: "fake", model: "no-existe" }))
  assertEquals((unknownModel as HarnessError).code, "unknown_model")

  const noDialect = modelService({
    providers: [{ id: "fake", routes: [{ id: "fake", dialect: "falta" }] }],
  })
  const unsupported = assertThrows(() => noDialect.resolve({ provider: "fake", model: "modelo" }))
  assertEquals((unsupported as HarnessError).code, "dialect_unsupported")
})

Deno.test("models: una ruta duplicada falla con duplicate_route, no gana la última", () => {
  const error = assertThrows(() =>
    modelService({
      providers: [
        provider,
        { id: "fake-2", routes: [{ id: "fake", dialect: "fake-chat" }] },
      ],
    })
  )
  assertEquals((error as HarnessError).code, "duplicate_route")

  const dialect = assertThrows(() =>
    modelService({
      providers: [provider, { id: "fake-2", dialects: fakeDialect() }],
    })
  )
  assertEquals((dialect as HarnessError).code, "invalid_input")
})

Deno.test("models: una ruta sin catálogo resuelve con metadata vacía", () => {
  const models = modelService({
    providers: [{
      id: "local",
      routes: [{ id: "local", dialect: "fake-chat" }],
      dialects: fakeDialect(),
    }],
  })
  const { info } = models.resolve({ provider: "local", model: "cualquiera" })
  assertEquals(info, { ref: { provider: "local", model: "cualquiera" } })
})

Deno.test("models: staticModels resuelve, proyecta la ventana del Llm y valida su default", () => {
  const a = { provider: "fake", model: "a" } as const
  const b = { provider: "fake", model: "b" } as const
  const llm: Llm = {
    model: { name: "a", contextWindow: 500 },
    complete: () => Promise.resolve({ content: "a" }),
  }
  const models = staticModels([{ ref: a, llm }, { ref: b, llm }], { default: a })
  assertEquals(models.resolve(a).info.contextWindow, 500)
  assertEquals(models.resolve(b).info.contextWindow, 500)
  assertEquals(models.catalog().length, 2)

  const unknown = assertThrows(() => models.resolve({ provider: "fake", model: "c" }))
  assertEquals((unknown as HarnessError).code, "unknown_model")
  const other = assertThrows(() => models.resolve({ provider: "otro", model: "a" }))
  assertEquals((other as HarnessError).code, "unknown_provider")

  const missing = assertThrows(() => staticModels([{ ref: a, llm }], { default: b }))
  assertEquals((missing as HarnessError).code, "invalid_input")
})

Deno.test("boundLlm: rellena el modelo, atiende otra ref y falla cerrado sin resolvedor", async () => {
  const requests: LlmRequest[] = []
  const llm: Llm = {
    complete: (request) => {
      requests.push(request)
      return Promise.resolve({ content: "ok" })
    },
  }
  const other = { provider: "otro", model: "x" } as const
  const router = boundLlm(llm, REF, { resolve: () => llm })

  await router.complete({ messages: [], tools: [] })
  await router.complete({ messages: [], tools: [], model: other })
  assertEquals(requests[0]?.model, REF)
  assertEquals(requests[1]?.model, other)

  // Sin resolvedor, pedir otro modelo no se responde con el equivocado: falla cerrado.
  const fixed = boundLlm(llm, REF)
  const error = assertThrows(() => fixed.complete({ messages: [], tools: [], model: other }))
  assertEquals((error as HarnessError).code, "unknown_model")
})

Deno.test("registros: providerComponent registra y modelsComponent resuelve desde ellos", async () => {
  const ctx = Context.create()
  await ctx.use(llmRegistriesComponent()).await()
  await ctx.use(providerComponent(provider)).await()
  await ctx.use(modelsComponent({ default: REF })).await()
  try {
    assertEquals(ctx.models.default, REF)
    assertEquals(ctx.models.resolve(REF).info.catalogId, "modelo:free")
    // Al desmontar el plugin, sus registros se retiran: la ref deja de resolver.
    await ctx.fiber.dispose()
    const ctx2 = Context.create()
    await ctx2.use(llmRegistriesComponent()).await()
    await ctx2.use(modelsComponent()).await()
    const error = assertThrows(() => ctx2.models.resolve(REF))
    assertEquals((error as HarnessError).code, "unknown_provider")
    await ctx2.fiber.dispose()
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("modelsProvider publica el servicio en el árbol", async () => {
  const ctx = Context.create()
  const models = staticModels([
    { ref: { provider: "fake", model: "a" }, llm: { complete: () => Promise.resolve({}) } },
  ], { default: { provider: "fake", model: "a" } })
  await ctx.use(modelsProvider(models)).await()
  try {
    assertEquals(ctx.models, models)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("models: sin default el servicio resuelve por ref y no adivina", () => {
  const models = staticModels([{ ref: REF, llm: { complete: () => Promise.resolve({}) } }])
  assertEquals(models.default, undefined)
  assertEquals(models.resolve(REF).info.catalogId, "modelo:free:nitro")
  const error = assertThrows(() => models.resolve({ provider: "fake", model: "otro" }))
  assertEquals((error as HarnessError).code, "unknown_model")
})

Deno.test("models: models.dev completa solo los campos ausentes y el proveedor gana", () => {
  const contribution: ProviderContribution = {
    id: "fake",
    routes: [{ id: "fake", dialect: "fake-chat" }],
    dialects: fakeDialect(),
    catalog: {
      modelsDev: { provider: "fake-dev" },
      entries: [
        { id: "nuevo", maxOutput: 7, provenance: { maxOutput: "fake" } },
        { id: "completo", contextWindow: 1_000 },
        { id: "alias:free" },
        { id: "sin-mapeo" },
      ],
    },
  }
  const models = modelService({
    providers: [contribution],
    modelsDev: {
      source: "models.dev@test",
      providers: {
        "fake-dev": {
          nuevo: { contextWindow: 100, supportsTools: true },
          completo: { contextWindow: 999, supportsTools: true },
          "alias:free": { contextWindow: 50 },
        },
      },
    },
  })

  const added = models.resolve({ provider: "fake", model: "nuevo" }).info
  assertEquals(added.contextWindow, 100)
  assertEquals(added.maxOutput, 7)
  assertEquals(added.supportsTools, true)
  assertEquals(added.provenance, {
    maxOutput: "fake",
    contextWindow: "models.dev@test",
    supportsTools: "models.dev@test",
  })

  // El proveedor reporta la ventana: models.dev no la pisa.
  const complete = models.resolve({ provider: "fake", model: "completo" }).info
  assertEquals(complete.contextWindow, 1_000)
  assertEquals(complete.supportsTools, true)
  assertEquals(complete.provenance, { supportsTools: "models.dev@test" })

  // Sin coincidencia no se adivina: el campo queda ausente.
  const unmatched = models.resolve({ provider: "fake", model: "sin-mapeo" }).info
  assertEquals(unmatched.contextWindow, undefined)
  assertEquals(unmatched.provenance, undefined)
})

Deno.test("models: el mapping de models.dev puede traducir alias del proveedor", () => {
  const contribution: ProviderContribution = {
    id: "fake",
    routes: [{ id: "fake", dialect: "fake-chat" }],
    dialects: fakeDialect(),
    catalog: {
      entries: [{ id: "modelo:free" }],
      modelsDev: {
        provider: "fake-dev",
        canonical: (id) => id.split(":")[0]!,
      },
    },
  }
  const models = modelService({
    providers: [contribution],
    modelsDev: {
      source: "models.dev@test",
      providers: { "fake-dev": { modelo: { contextWindow: 42 } } },
    },
  })
  const info = models.resolve({ provider: "fake", model: "modelo:free" }).info
  assertEquals(info.catalogId, "modelo:free")
  assertEquals(info.contextWindow, 42)
  assertEquals(info.provenance, { contextWindow: "models.dev@test" })
})

Deno.test("models: sin mapping de models.dev la entrada queda intacta", () => {
  const models = modelService({
    providers: [{
      id: "fake",
      routes: [{ id: "fake", dialect: "fake-chat" }],
      dialects: fakeDialect(),
      catalog: { entries: [{ id: "modelo" }] },
    }],
    modelsDev: {
      source: "models.dev@test",
      providers: { fake: { modelo: { contextWindow: 42 } } },
    },
  })
  const info = models.resolve({ provider: "fake", model: "modelo" }).info
  assertEquals(info.contextWindow, undefined)
})

Deno.test("models: un plugin puede aceptar un string sin entrada y aportar avisos", () => {
  const contribution: ProviderContribution = {
    id: "fake",
    routes: [{ id: "fake", dialect: "fake-chat" }],
    dialects: fakeDialect(),
    catalog: {
      entries: [{ id: "modelo" }],
      entryFor: (model) => model.startsWith("@preset/") ? undefined : model,
      warnings: (model) => model.startsWith("@preset/") ? ["preset opaco"] : [],
    },
  }
  const models = modelService({ providers: [contribution] })

  const preset = models.resolve({ provider: "fake", model: "@preset/code-reviewer" }).info
  assertEquals(preset.catalogId, undefined)
  assertEquals(preset.contextWindow, undefined)
  assertEquals(preset.warnings, ["preset opaco"])

  const known = models.resolve({ provider: "fake", model: "modelo" }).info
  assertEquals(known.catalogId, "modelo")
  assertEquals(known.warnings, undefined)
})

Deno.test("models: el resolutor sella el turno con la ref y el dialecto que atendió", async () => {
  const contribution: ProviderContribution = {
    id: "fake",
    routes: [{ id: "fake", dialect: "fake-chat" }],
    dialects: [{
      id: "fake-chat",
      create: () => ({
        complete: () =>
          Promise.resolve({
            content: "ok",
            served: {
              provider: "served",
              serviceTier: "priority",
              cost: 0.25,
              generationId: "gen-1",
            },
          }),
      }),
    }],
  }
  const models = modelService({ providers: [contribution] })
  const response = await models.resolve({ provider: "fake", model: "modelo" }).llm.complete({
    messages: [],
    tools: [],
  })
  assertEquals(response.turn, {
    model: { provider: "fake", model: "modelo" },
    dialect: "fake-chat",
    provider: "served",
    serviceTier: "priority",
    cost: 0.25,
    generationId: "gen-1",
  })
})
