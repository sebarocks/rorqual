/**
 * Lista corta de modelos elegidos a mano (M19).
 *
 * El catálogo del servidor se usa para validar, no para pintar un `<select>` enorme. Estas pruebas
 * cubren el formato guardado, la validación contra el catálogo y el caso de una ruta sin catálogo.
 */
import { assertEquals } from "@std/assert"
import {
  acceptsModel,
  addModel,
  catalogModel,
  modelsFor,
  parseAddedModels,
  removeModel,
  serializeAddedModels,
} from "../basic/lib/model-catalog.js"

const providers = [
  {
    route: "openai",
    dialect: "openai-auto",
    models: [
      { provider: "openai", model: "gpt-5.2", contextWindow: 400000 },
      { provider: "openai", model: "gpt-5-mini" },
    ],
  },
  {
    route: "openai-compatible",
    dialect: "openai-auto",
    models: [],
  },
]

Deno.test("model-catalog: el JSON guardado se normaliza y descarta basura", () => {
  assertEquals(parseAddedModels(undefined), {})
  assertEquals(parseAddedModels(""), {})
  assertEquals(parseAddedModels("no es json"), {})
  assertEquals(parseAddedModels("[]"), {})
  assertEquals(
    parseAddedModels(
      JSON.stringify({
        openai: ["gpt-5.2", "gpt-5.2", " gpt-5-mini ", "", 7, "con espacio"],
        "openai-compatible": ["llama-3.3"],
        vacio: [],
      }),
    ),
    { openai: ["gpt-5.2", "gpt-5-mini"], "openai-compatible": ["llama-3.3"] },
  )
})

Deno.test("model-catalog: la serialización es estable y conserva el orden agregado", () => {
  const added = { openai: ["gpt-5-mini", "gpt-5.2"], empty: [] }
  assertEquals(serializeAddedModels(added), '{"openai":["gpt-5-mini","gpt-5.2"]}')
  assertEquals(parseAddedModels(serializeAddedModels(added)), {
    openai: ["gpt-5-mini", "gpt-5.2"],
  })
})

Deno.test("model-catalog: agrega solo ids del catálogo y avisa del resto", () => {
  const empty = {}
  const ok = addModel(empty, "openai", "gpt-5.2", providers)
  assertEquals(ok.ok, true)
  if (!ok.ok) throw new Error("expected ok")
  assertEquals(ok.model, "gpt-5.2")
  assertEquals(modelsFor(ok.added, "openai"), ["gpt-5.2"])

  const unknown = addModel(empty, "openai", "gpt-9", providers)
  assertEquals(unknown, {
    ok: false,
    error: "El modelo no está en el catálogo de openai.",
  })

  const missingProvider = addModel(empty, "", "gpt-5.2", providers)
  assertEquals(missingProvider.ok, false)

  const emptyId = addModel(empty, "openai", "   ", providers)
  assertEquals(emptyId.ok, false)

  const spaces = addModel(empty, "openai", "gpt 5", providers)
  assertEquals(spaces.ok, false)
  if (!spaces.ok) assertEquals(spaces.error.includes("espacios"), true)

  const duplicate = addModel(ok.added, "openai", "gpt-5.2", providers)
  assertEquals(duplicate.ok, false)
  if (!duplicate.ok) assertEquals(duplicate.error.includes("ya está"), true)
})

Deno.test("model-catalog: una ruta sin catálogo acepta el id tal cual", () => {
  assertEquals(acceptsModel(providers[1]!, "cualquier-cosa"), true)
  const ok = addModel({}, "openai-compatible", "llama-3.3", providers)
  assertEquals(ok.ok, true)
  if (ok.ok) assertEquals(modelsFor(ok.added, "openai-compatible"), ["llama-3.3"])
})

Deno.test("model-catalog: quitar borra la ruta vacía y conserva las demás", () => {
  const added = { openai: ["gpt-5.2", "gpt-5-mini"], "openai-compatible": ["llama-3.3"] }
  assertEquals(removeModel(added, "openai", "gpt-5.2"), {
    openai: ["gpt-5-mini"],
    "openai-compatible": ["llama-3.3"],
  })
  assertEquals(removeModel(added, "openai-compatible", "llama-3.3"), {
    openai: ["gpt-5.2", "gpt-5-mini"],
  })
  assertEquals(removeModel(added, "openai", "nope"), added)
})

Deno.test("model-catalog: la metadata sale del catálogo, no del id", () => {
  assertEquals(catalogModel(providers, "openai", "gpt-5.2")?.contextWindow, 400000)
  assertEquals(catalogModel(providers, "openai", "gpt-9"), undefined)
  assertEquals(catalogModel(providers, "nope", "gpt-5.2"), undefined)
})
