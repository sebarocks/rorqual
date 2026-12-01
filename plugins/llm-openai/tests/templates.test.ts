import { assertEquals, assertThrows } from "@std/assert"
import { llmTransport, modelService } from "@rorqual/harness"
import { openAiCompatibleTemplate, openAiDialects, openAiTemplate } from "../mod.ts"

Deno.test("plantillas OpenAI: rutas independientes, descubrimiento y credenciales opcionales", async () => {
  const calls: { url: string; method?: string; authorization: string | null }[] = []
  const models = modelService({
    providers: [
      openAiDialects(),
      openAiTemplate.contribution({
        id: "api",
        dialect: "openai-auto",
        credential: { store: "api" },
      }),
      openAiCompatibleTemplate.contribution({
        id: "casa",
        dialect: "openai-auto",
        baseUrl: "http://casa.test/v1",
      }),
      openAiCompatibleTemplate.contribution({
        id: "taller",
        dialect: "openai-auto",
        baseUrl: "https://taller.test/v1",
        credential: { store: "taller" },
      }),
    ],
    transport: llmTransport({
      credential: (ref) => Promise.resolve(`secret-${ref.store}`),
      fetch: (input, init) => {
        const url = String(input)
        calls.push({
          url,
          method: init?.method,
          authorization: new Headers(init?.headers).get("authorization"),
        })
        const id = url.includes("casa.test")
          ? "local"
          : url.includes("taller.test")
          ? "remoto"
          : "gpt-5.2"
        return Promise.resolve(Response.json({ data: [{ id }] }))
      },
    }),
  })
  assertEquals(modelService({ providers: [openAiDialects()] }).providers(), [])
  assertEquals(models.catalog(), [])
  assertThrows(() => models.resolve({ provider: "api", model: "gpt-5.2" }))
  assertThrows(() => models.resolve({ provider: "casa", model: "local" }))
  await models.connect!("casa")
  await models.connect!("taller")
  await models.connect!("api")
  assertEquals(calls, [
    { url: "http://casa.test/v1/models", method: "GET", authorization: null },
    { url: "https://taller.test/v1/models", method: "GET", authorization: "Bearer secret-taller" },
    { url: "https://api.openai.com/v1/models", method: "GET", authorization: "Bearer secret-api" },
  ])
  assertEquals(models.catalog().map((entry) => entry.ref), [
    { provider: "api", model: "gpt-5.2" },
    { provider: "casa", model: "local" },
    { provider: "taller", model: "remoto" },
  ])
  assertEquals(models.resolve({ provider: "api", model: "gpt-5.2" }).info.contextWindow, 400_000)
  assertThrows(() => models.resolve({ provider: "casa", model: "remoto" }))
  assertThrows(() => models.resolve({ provider: "api", model: "gpt-4o" }))
})
