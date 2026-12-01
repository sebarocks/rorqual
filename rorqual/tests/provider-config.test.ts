import { assertEquals, assertRejects, assertThrows } from "@std/assert"
import {
  fileProviderConfigStore,
  parseProviderConfig,
  type ProviderConfig,
  ProviderConfigError,
  validateProviderConfig,
} from "../src/provider-config.ts"

const config: ProviderConfig = {
  version: 1,
  routes: [
    {
      id: "casa",
      template: "openai-compatible",
      dialect: "openai-auto",
      baseUrl: "http://192.168.1.20:8000/v1",
      credential: { store: "casa", file: { path: "/secrets/api", key: "key" }, env: ["API_KEY"] },
      headers: { "X-Client": "rorqual" },
      defaults: { params: { temperature: 0.5 }, body: { nested: [true, null] }, timeoutMs: 1000 },
    },
    { id: "taller", template: "openai-compatible", baseUrl: "https://example.com/v1" },
    { id: "openai", template: "openai" },
  ],
  default: { provider: "casa", model: "qwen3-coder" },
  onboarding: { version: 1, completedAt: "2026-01-02T03:04:05.000Z" },
}

function invalid(value: unknown, path: string, reason: string) {
  const error = assertThrows(
    () => validateProviderConfig(value, "/test/providers.json"),
    ProviderConfigError,
  )
  assertEquals(error.code, "invalid_input")
  assertEquals(error.path, path)
  assertEquals(error.reason.includes(reason), true, error.message)
  assertEquals(error.message.includes(`${path}:`), true, error.message)
}

Deno.test("providers: configuración y referencias válidas se conservan sin resolver catálogo", () => {
  assertEquals(parseProviderConfig(JSON.stringify(config)), config)
  assertEquals(validateProviderConfig({ version: 1, routes: [] }), { version: 1, routes: [] })
})

Deno.test("providers: versión, rutas, campos y modelos estáticos fallan con ruta y motivo", () => {
  invalid({}, "$.version", "version")
  invalid({ version: 2, routes: [] }, "$.version", "version")
  invalid({ version: 1 }, "$.routes", "array")
  invalid(
    { version: 1, routes: [{ id: "a", template: "openai", models: [] }] },
    "$.routes[0].models",
    "connect",
  )
  invalid(
    { version: 1, routes: [{ id: "a", template: "openai" }, { id: "a", template: "google" }] },
    "$.routes[1].id",
    "duplicate",
  )
  invalid({ version: 1, routes: [{ id: "../bad", template: "openai" }] }, "$.routes[0].id", "match")
  invalid(
    { version: 1, routes: [{ id: "a", template: "other" }] },
    "$.routes[0].template",
    "unknown",
  )
  invalid(
    { version: 1, routes: [{ id: "a", template: "openai", typo: 1 }] },
    "$.routes[0][<unknown field>]",
    "unknown",
  )
  const error = assertThrows(() => parseProviderConfig("{", "/x"), ProviderConfigError)
  assertEquals(error.path, "$")
  assertEquals(error.reason, "invalid JSON")
})

Deno.test("providers: endpoints absolutos HTTP(S) sin credenciales ni parámetros", () => {
  for (
    const url of [
      "/relative",
      "ftp://example.org",
      "https://user:pass@example.org",
      "https://@example.org",
      "https:example.org",
      "https://example.org?key=secret",
      "https://example.org/#fragment",
      " https://example.org",
    ]
  ) {
    invalid(
      { version: 1, routes: [{ id: "a", template: "openai", baseUrl: url }] },
      "$.routes[0].baseUrl",
      "HTTP(S)",
    )
  }
  invalid(
    { version: 1, routes: [{ id: "a", template: "openai-compatible" }] },
    "$.routes[0].baseUrl",
    "required",
  )
})

Deno.test("providers: referencias, headers, defaults y selección se validan", () => {
  const route = (extra: object) => ({
    version: 1,
    routes: [{ id: "a", template: "google", ...extra }],
  })
  invalid(route({ credential: {} }), "$.routes[0].credential", "reference")
  invalid(
    route({ credential: { value: "secret" } }),
    "$.routes[0].credential[<unknown field>]",
    "unknown",
  )
  invalid(route({ credential: { env: [] } }), "$.routes[0].credential.env", "non-empty")
  invalid(route({ credential: { env: ["invalid-name"] } }), "$.routes[0].credential.env[0]", "name")
  invalid(
    route({ credential: { file: { path: "" } } }),
    "$.routes[0].credential.file.path",
    "non-empty",
  )
  invalid(
    route({ headers: { authorization: "secret" } }),
    "$.routes[0].headers[<key>]",
    "credential",
  )
  invalid(
    route({ headers: { "X-Client": "line\r\ninjection" } }),
    "$.routes[0].headers[<key>]",
    "safe",
  )
  invalid(route({ defaults: { timeoutMs: 0 } }), "$.routes[0].defaults.timeoutMs", "positive")
  invalid(
    route({ defaults: { params: { bad: undefined } } }),
    "$.routes[0].defaults.params[<key>]",
    "JSON",
  )
  invalid(
    { ...route({}), default: { provider: "b", model: "m" } },
    "$.default.provider",
    "configured route",
  )
  invalid({ ...route({}), default: { provider: "a", model: "" } }, "$.default.model", "non-empty")
  invalid(
    { ...route({}), onboarding: { version: 1, completedAt: "2026-02-30T01:00:00Z" } },
    "$.onboarding.completedAt",
    "valid",
  )
})

Deno.test("providers: errores tipados no exponen source, claves arbitrarias ni valores", () => {
  const secret = "sensitive-credential-value"
  const source = `/secret/${secret}`
  const route = (extra: object) => ({
    version: 1,
    routes: [{ id: "a", template: "google", ...extra }],
  })
  const examples: [unknown, string][] = [
    [route({ [secret]: true }), "$.routes[0][<unknown field>]"],
    [route({ headers: { [secret]: 5 } }), "$.routes[0].headers[<key>]"],
    [route({ defaults: { body: { [secret]: undefined } } }), "$.routes[0].defaults.body[<key>]"],
    [route({ baseUrl: `https://user:${secret}@example.com` }), "$.routes[0].baseUrl"],
  ]
  for (const [value, path] of examples) {
    const error = assertThrows(() => validateProviderConfig(value, source), ProviderConfigError)
    assertEquals(error.path, path)
    assertEquals(error.message.includes(secret), false)
    assertEquals(error.reason.includes(secret), false)
  }
  const parseError = assertThrows(
    () => parseProviderConfig(`{${secret}`, source),
    ProviderConfigError,
  )
  assertEquals(parseError.message.includes(secret), false)
  assertEquals(parseError.path, "$")
})

Deno.test("providers: store usa escritura atómica del puerto y falla cerrado", async () => {
  let file: string | undefined
  let failWrite = false
  const directories: string[] = []
  const fileSystem = {
    ensureDirectory(path: string) {
      directories.push(path)
      return Promise.resolve()
    },
    readTextFile(_path: string) {
      return Promise.resolve(file)
    },
    writePrivateFile(_path: string, content: string) {
      if (failWrite) return Promise.reject(new Error("publish failed"))
      file = content
      return Promise.resolve()
    },
  }
  const store = fileProviderConfigStore({ path: "/home/test/providers.json", fileSystem })
  assertEquals(await store.read(), { version: 1, routes: [] })
  await store.write(config)
  assertEquals(directories, ["/home/test"])
  assertEquals(await store.read(), config)
  const original = file
  failWrite = true
  const external = await assertRejects(
    () => store.write({ version: 1, routes: [] }),
    Error,
    "publish failed",
  )
  assertEquals(external instanceof ProviderConfigError, false)
  assertEquals(file, original)
  await assertRejects(
    () => store.write({ version: 2, routes: [] } as unknown as ProviderConfig),
    Error,
    "$.version",
  )
  assertEquals(file, original)
  file = "broken"
  await assertRejects(() => store.read(), ProviderConfigError, "$: invalid JSON")
})
