import { assertEquals, assertThrows } from "@std/assert"
import { llmTransport, modelService } from "@rorqual/harness"
import { anthropicDialects, anthropicTemplate } from "../mod.ts"

Deno.test("plantilla Anthropic: catálogo vacío, ruta y autenticación configurables", async () => {
  let request: { url: string; method?: string; headers: Headers } | undefined
  const contribution = anthropicTemplate.contribution({
    id: "claude-casa",
    dialect: anthropicTemplate.dialect,
    baseUrl: "https://proxy.test/anthropic",
    credential: { store: "casa" },
    headers: { "anthropic-version": "override", "x-extra": "ok" },
    defaults: { timeoutMs: 5000 },
  })
  assertEquals(contribution.routes?.[0]?.defaults, { timeoutMs: 5000 })
  assertEquals(modelService({ providers: [anthropicDialects()] }).providers(), [])
  const models = modelService({
    providers: [anthropicDialects(), contribution],
    transport: llmTransport({
      credential: () => Promise.resolve("test-key"),
      fetch: (input, init) => {
        request = { url: String(input), method: init?.method, headers: new Headers(init?.headers) }
        return Promise.resolve(
          Response.json({ data: [{ id: "claude-sonnet-4.5" }], has_more: false }),
        )
      },
    }),
  })
  assertEquals(models.catalog(), [])
  assertThrows(() => models.resolve({ provider: "claude-casa", model: "claude-sonnet-4.5" }))
  await models.connect!("claude-casa")
  assertEquals(request?.url, "https://proxy.test/anthropic/v1/models?limit=1000")
  assertEquals(request?.method, "GET")
  assertEquals(request?.headers.get("x-api-key"), "test-key")
  assertEquals(request?.headers.get("anthropic-version"), "override")
  assertEquals(request?.headers.get("x-extra"), "ok")
  assertEquals(models.catalog().map((entry) => entry.ref.model), ["claude-sonnet-4.5"])
  assertThrows(() => models.resolve({ provider: "claude-casa", model: "claude-haiku-4.5" }))
})
