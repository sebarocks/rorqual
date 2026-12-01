import { assertEquals, assertThrows } from "@std/assert"
import { llmTransport, modelService } from "@rorqual/harness"
import { openRouterDialects, openRouterTemplate } from "../mod.ts"

Deno.test("plantilla OpenRouter: solo modelos descubiertos y endpoint configurado", async () => {
  let request: { url: string; method?: string; headers: Headers } | undefined
  const contribution = openRouterTemplate.contribution({
    id: "router-casa",
    dialect: openRouterTemplate.dialect,
    baseUrl: "https://proxy.test/api/v1",
    credential: { store: "casa" },
    headers: { "x-extra": "ok" },
    defaults: { timeoutMs: 5000 },
  })
  assertEquals(contribution.routes?.[0]?.defaults, { timeoutMs: 5000 })
  assertEquals(modelService({ providers: [openRouterDialects()] }).providers(), [])
  const models = modelService({
    providers: [openRouterDialects(), contribution],
    transport: llmTransport({
      credential: () => Promise.reject(new Error("la lista es pública")),
      fetch: (input, init) => {
        request = { url: String(input), method: init?.method, headers: new Headers(init?.headers) }
        return Promise.resolve(Response.json({
          data: [{ id: "openai/gpt-5.2" }, { id: "nuevo/modelo:variante-futura" }],
        }))
      },
    }),
  })
  assertEquals(models.catalog(), [])
  assertThrows(() => models.resolve({ provider: "router-casa", model: "openai/gpt-5.2" }))
  assertThrows(() => models.resolve({ provider: "router-casa", model: "@preset/example" }))
  await models.connect!("router-casa")
  assertEquals(request?.url, "https://proxy.test/api/v1/models")
  assertEquals(request?.method, "GET")
  assertEquals(request?.headers.get("authorization"), null)
  assertEquals(request?.headers.get("x-openrouter-metadata"), "enabled")
  assertEquals(request?.headers.get("x-extra"), "ok")
  assertEquals(models.catalog().map((entry) => entry.ref.model), [
    "openai/gpt-5.2",
    "nuevo/modelo:variante-futura",
  ])
  assertEquals(
    models.resolve({ provider: "router-casa", model: "nuevo/modelo:variante-futura" }).info.ref
      .model,
    "nuevo/modelo:variante-futura",
  )
  assertThrows(() => models.resolve({ provider: "router-casa", model: "@preset/example" }))
  assertThrows(() => models.resolve({ provider: "router-casa", model: "openai/gpt-4o" }))
})
