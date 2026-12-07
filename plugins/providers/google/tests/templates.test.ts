import { assertEquals, assertThrows } from "@std/assert"
import { llmTransport, modelService } from "@rorqual/harness"
import { GOOGLE_INTERACTIONS, googleDialects, googleTemplate } from "../mod.ts"

Deno.test("plantilla Google: catálogo vacío y ruta con autenticación propia", async () => {
  let request: { url: string; method?: string; headers: Headers } | undefined
  assertEquals(googleTemplate.dialect, GOOGLE_INTERACTIONS)
  const contribution = googleTemplate.contribution({
    id: "gemini-casa",
    dialect: googleTemplate.dialect,
    baseUrl: "https://proxy.test/google",
    credential: { store: "casa" },
    headers: { "x-extra": "ok" },
    defaults: { timeoutMs: 5000 },
  })
  assertEquals(contribution.routes?.[0]?.dialect, GOOGLE_INTERACTIONS)
  assertEquals(contribution.routes?.[0]?.defaults, { timeoutMs: 5000 })
  assertEquals(modelService({ providers: [googleDialects()] }).providers(), [])
  const models = modelService({
    providers: [googleDialects(), contribution],
    transport: llmTransport({
      credential: () => Promise.resolve("test-key"),
      fetch: (input, init) => {
        request = { url: String(input), method: init?.method, headers: new Headers(init?.headers) }
        return Promise.resolve(
          Response.json({
            models: [{
              name: "models/gemini-2.5-pro",
              supportedGenerationMethods: ["generateContent"],
            }],
          }),
        )
      },
    }),
  })
  assertEquals(models.catalog(), [])
  assertThrows(() => models.resolve({ provider: "gemini-casa", model: "gemini-2.5-pro" }))
  await models.connect!("gemini-casa")
  assertEquals(request?.url, "https://proxy.test/google/v1/models?pageSize=1000")
  assertEquals(request?.method, "GET")
  assertEquals(request?.headers.get("x-goog-api-key"), "test-key")
  assertEquals(request?.headers.get("x-extra"), "ok")
  assertEquals(models.catalog().map((entry) => entry.ref.model), ["gemini-2.5-pro"])
  assertThrows(() => models.resolve({ provider: "gemini-casa", model: "gemini-2.5-flash" }))
})
