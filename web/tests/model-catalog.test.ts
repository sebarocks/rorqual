/**
 * Modelo elegido para las sesiones nuevas (M19, D297).
 *
 * El catálogo del servidor se lista en Ajustes y se usa para validar la ref guardada. Estas pruebas
 * cubren el formato persistido, la contratación contra el catálogo, el filtro de la lista y el caso
 * de una ruta sin catálogo, que acepta ids opacos.
 */
import { assertEquals } from "@std/assert"
import {
  acceptsModel,
  catalogModel,
  filterModels,
  MODEL_CHOICE_KEY,
  modelChoice,
  parseModelChoice,
  providerModels,
  resolveModelChoice,
  serializeModelChoice,
} from "../basic/lib/model-catalog.js"

const providers = [
  {
    route: "openai",
    dialect: "openai-auto",
    source: "pinned",
    models: [
      { provider: "openai", model: "gpt-5.2", contextWindow: 400000 },
      { provider: "openai", model: "gpt-5-mini" },
    ],
  },
  {
    route: "openai-compatible",
    dialect: "openai-auto",
    source: "deployment",
    models: [],
  },
]

Deno.test("model-catalog: la clave guardada conserva la versión", () => {
  assertEquals(MODEL_CHOICE_KEY, "rorqual.model.v1")
})

Deno.test("model-catalog: normaliza una ref y descarta formas inválidas", () => {
  assertEquals(modelChoice({ provider: " openai ", model: " gpt-5.2 " }), {
    provider: "openai",
    model: "gpt-5.2",
  })
  assertEquals(modelChoice(undefined), undefined)
  assertEquals(modelChoice(null), undefined)
  assertEquals(modelChoice([]), undefined)
  assertEquals(modelChoice({ provider: "", model: "gpt-5.2" }), undefined)
  assertEquals(modelChoice({ provider: "openai", model: "  " }), undefined)
  assertEquals(modelChoice({ provider: "openai", model: "gpt 5" }), undefined)
  assertEquals(modelChoice({ provider: 7, model: "gpt-5.2" }), undefined)
})

Deno.test("model-catalog: el JSON guardado se ignora si no es una ref válida", () => {
  assertEquals(parseModelChoice(undefined), undefined)
  assertEquals(parseModelChoice(""), undefined)
  assertEquals(parseModelChoice("no es json"), undefined)
  assertEquals(parseModelChoice("[]"), undefined)
  assertEquals(parseModelChoice('{"provider":"openai"}'), undefined)
  assertEquals(
    parseModelChoice('{"provider":"openai","model":"gpt-5.2"}'),
    { provider: "openai", model: "gpt-5.2" },
  )
})

Deno.test("model-catalog: la serialización es estable y vacía el default", () => {
  assertEquals(serializeModelChoice(undefined), "")
  const choice = { provider: "openai", model: "gpt-5.2" }
  assertEquals(serializeModelChoice(choice), '{"provider":"openai","model":"gpt-5.2"}')
  assertEquals(parseModelChoice(serializeModelChoice(choice)), choice)
})

Deno.test("model-catalog: la ref se contrata contra el catálogo vigente", () => {
  assertEquals(
    resolveModelChoice({ provider: "openai", model: "gpt-5.2" }, providers),
    { provider: "openai", model: "gpt-5.2" },
  )
  assertEquals(
    resolveModelChoice({ provider: "openai-compatible", model: "llama-3.3" }, providers),
    { provider: "openai-compatible", model: "llama-3.3" },
  )
  assertEquals(resolveModelChoice({ provider: "openai", model: "gpt-9" }, providers), undefined)
  assertEquals(resolveModelChoice({ provider: "nope", model: "gpt-5.2" }, providers), undefined)
  assertEquals(resolveModelChoice(undefined, providers), undefined)
})

Deno.test("model-catalog: una ruta sin catálogo acepta el id tal cual", () => {
  assertEquals(acceptsModel(providers[1]!, "cualquier-cosa"), true)
  assertEquals(acceptsModel(providers[0]!, "gpt-9"), false)
  assertEquals(acceptsModel(providers[0]!, "gpt-5.2"), true)
  assertEquals(acceptsModel(undefined, "gpt-5.2"), false)
})

Deno.test("model-catalog: el catálogo de la ruta sale del payload del servidor", () => {
  assertEquals(providerModels(providers, "openai").map((entry) => entry.model), [
    "gpt-5.2",
    "gpt-5-mini",
  ])
  assertEquals(providerModels(providers, "openai-compatible"), [])
  assertEquals(providerModels(providers, "nope"), [])
})

Deno.test("model-catalog: el filtro ignora mayúsculas y espacios", () => {
  const models = providerModels(providers, "openai")
  assertEquals(filterModels(models, "").length, 2)
  assertEquals(filterModels(models, "   ").length, 2)
  assertEquals(filterModels(models, "GPT-5-M").map((entry) => entry.model), ["gpt-5-mini"])
  assertEquals(filterModels(models, "5.2").map((entry) => entry.model), ["gpt-5.2"])
  assertEquals(filterModels(models, "claude").length, 0)
})

Deno.test("model-catalog: la metadata sale del catálogo, no del id", () => {
  assertEquals(catalogModel(providers, "openai", "gpt-5.2")?.contextWindow, 400000)
  assertEquals(catalogModel(providers, "openai", "gpt-9"), undefined)
  assertEquals(catalogModel(providers, "nope", "gpt-5.2"), undefined)
})
