import { assertEquals, assertRejects, assertStringIncludes } from "@std/assert"
import type {
  ModelInfo,
  ProviderCatalogInfo,
  ProviderContribution,
  RoutePreset,
} from "../src/contracts.ts"
import { credentialService } from "../src/credentials.ts"
import { managedModelService } from "../src/models.ts"
import { providerAdmin, type ProviderAdminTemplate } from "../src/provider-admin.ts"
import { parseProviderConfig, type ProviderConfig } from "../src/provider-config.ts"

const secret = "SECRET_dont_publish"
const template: ProviderAdminTemplate = {
  id: "openai",
  dialect: "openai-auto",
  baseUrl: "https://api.example/v1",
  credentialEnv: ["OPENAI_API_KEY"],
  baseUrlEnv: "OPENAI_BASE_URL",
  contribution: (route) => ({
    id: route.id,
    routes: [route],
    catalog: { entries: [{ id: "pinned" }] },
  }),
}
const compatible: ProviderAdminTemplate = {
  id: "openai-compatible",
  dialect: "openai-auto",
  credentialEnv: [],
  contribution: (route) => ({ id: route.id, routes: [route] }),
}

function setup(initial: ProviderConfig = { version: 1, routes: [] }) {
  let saved = structuredClone(initial)
  const secrets = new Map<string, string>()
  const snapshots = new Map<string, ProviderCatalogInfo>()
  let routes: readonly RoutePreset[] = []
  let contributions: readonly ProviderContribution[] = []
  let failingConnect = false
  let failingWrite = false
  let writes = 0
  const models = {
    models: {
      providers: () =>
        routes.map((route) =>
          snapshots.get(route.id) ?? {
            route: route.id,
            dialect: route.dialect,
            source: "none" as const,
            models: [],
          }
        ),
      connect: (id: string) => {
        if (failingConnect) return Promise.reject(new Error(`Bearer ${secret} body ${secret}`))
        const route = routes.find((item) => item.id === id)!
        const model: ModelInfo = { ref: { provider: id, model: "live" } }
        snapshots.set(id, {
          route: id,
          dialect: route.dialect,
          source: "connected",
          models: [model],
        })
        return Promise.resolve({
          provider: id,
          hash: "hash",
          added: ["live"],
          removed: [],
          changed: [],
        })
      },
    },
    replace: (
      input: { providers: readonly ProviderContribution[]; invalidate?: readonly string[] },
    ) => {
      contributions = input.providers
      routes = contributions.flatMap((item) => item.routes ?? [])
      for (const id of input.invalidate ?? []) snapshots.delete(id)
      return Promise.resolve()
    },
    hydrate: () => Promise.resolve(),
  }
  const credentials = credentialService({
    store: {
      read: (name) => Promise.resolve(secrets.get(name)),
      write: (name, value) => {
        secrets.set(name, value)
        return Promise.resolve()
      },
      remove: (name) => {
        secrets.delete(name)
        return Promise.resolve()
      },
    },
  })
  const admin = providerAdmin({
    store: {
      read: () => Promise.resolve(structuredClone(saved)),
      write: (config) => {
        if (failingWrite) return Promise.reject(new Error(secret))
        writes++
        saved = structuredClone(config)
        return Promise.resolve()
      },
    },
    templates: [template, compatible],
    models,
    credentials,
    environment: { OPENAI_API_KEY: secret, OPENAI_BASE_URL: "https://gateway.example/private/v1" },
    now: () => new Date("2026-01-01T00:00:00.000Z"),
  })
  return {
    admin,
    secrets,
    get saved() {
      return saved
    },
    get writes() {
      return writes
    },
    get contributions() {
      return contributions
    },
    failConnect(value: boolean) {
      failingConnect = value
    },
    failWrite(value: boolean) {
      failingWrite = value
    },
  }
}

Deno.test("detección explícita importa al store sin exponer secretos ni URL privada", async () => {
  const h = setup()
  assertEquals(await h.admin.detect(), [{
    template: "openai",
    credentialEnv: "OPENAI_API_KEY",
    baseUrl: "https://gateway.example",
    configured: false,
  }])
  assertEquals(h.writes, 0)
  const report = await h.admin.autoDetect()
  assertEquals(report.created[0]?.readiness.state, "ready")
  assertEquals(report.failed, [])
  assertEquals(h.saved.routes[0]?.credential, { store: "openai" })
  assertEquals(h.saved.routes[0]?.baseUrl, "https://gateway.example/private/v1")
  assertEquals(h.secrets.get("openai"), secret)
  assertEquals(h.contributions[0]?.catalog?.entries, [])
  assertEquals(JSON.stringify(report).includes(secret), false)
  assertEquals(JSON.stringify(h.saved).includes(secret), false)
  assertEquals((await h.admin.autoDetect()).existing, ["openai"])
})

Deno.test("rutas locales concurrentes, default, edición, baja y onboarding", async () => {
  const h = setup()
  await Promise.all([
    h.admin.create({
      id: "casa",
      template: "openai-compatible",
      baseUrl: "http://localhost:8080/v1",
    }),
    h.admin.create({
      id: "taller",
      template: "openai-compatible",
      baseUrl: "http://localhost:9090/v1",
    }),
  ])
  assertEquals(h.saved.routes.map((route) => route.id), ["casa", "taller"])
  assertEquals((await h.admin.list()).routes.map((route) => route.readiness.state), [
    "ready",
    "ready",
  ])
  await assertRejects(() => h.admin.setDefault({ provider: "casa", model: "pinned" }))
  await h.admin.setDefault({ provider: "casa", model: "live" })
  assertEquals(h.saved.default, { provider: "casa", model: "live" })
  await h.admin.update("casa", { baseUrl: "http://localhost:8081/v1" }, { connect: false })
  assertEquals(h.saved.default, { provider: "casa", model: "live" })
  assertEquals((await h.admin.list()).routes[0]?.readiness.state, "no_catalog")
  await h.admin.connect("casa")
  await h.admin.setDefault({ provider: "casa", model: "live" })
  await h.admin.remove("casa")
  assertEquals(h.saved.default, undefined)
  await h.admin.complete()
  assertEquals(h.saved.onboarding, { version: 1, completedAt: "2026-01-01T00:00:00.000Z" })
})

Deno.test("editar elimina referencias opcionales y conserva el default registrado", async () => {
  const h = setup()
  await h.admin.create({
    id: "openai",
    template: "openai",
    credential: { store: "openai" },
  })
  await h.admin.login("openai", secret)
  await h.admin.connect("openai")
  await h.admin.setDefault({ provider: "openai", model: "live" })
  await h.admin.update("openai", { credential: null }, { connect: false })
  assertEquals(h.saved.routes[0]?.credential, undefined)
  assertEquals(h.saved.default, { provider: "openai", model: "live" })
  assertEquals((await h.admin.list()).routes[0]?.readiness.state, "no_catalog")
})

Deno.test("fallos son sanitizados; credenciales y conexión pueden reintentarse", async () => {
  const h = setup()
  h.failConnect(true)
  const route = await h.admin.create({
    id: "openai",
    template: "openai",
    credential: { store: "openai" },
  })
  assertEquals(route.readiness.state, "missing_credential")
  await h.admin.login("openai", secret)
  const failed = await h.admin.connect("openai")
  assertEquals(failed.readiness.state, "connect_failed")
  assertEquals(failed.connect?.error, "Provider connection failed")
  assertEquals(JSON.stringify(await h.admin.list()).includes(secret), false)
  h.failConnect(false)
  assertEquals((await h.admin.connect("openai")).readiness.state, "ready")
  assertEquals((await h.admin.logout("openai")).readiness.state, "missing_credential")
  h.failWrite(true)
  const err = await assertRejects(() => h.admin.complete())
  assertStringIncludes((err as Error).message, "Unable to save")
  assertEquals((err as Error).message.includes(secret), false)
  h.failWrite(false)
  await h.admin.complete()
})

Deno.test("seam real hidrata snapshots y mantiene rutas aisladas al reiniciar", async () => {
  let config: ProviderConfig = { version: 1, routes: [] }
  const files = new Map<string, Uint8Array>()
  const cache = {
    read: (namespace: string, key: string) => Promise.resolve(files.get(`${namespace}/${key}`)),
    write: (namespace: string, key: string, bytes: Uint8Array) => {
      files.set(`${namespace}/${key}`, bytes)
      return Promise.resolve()
    },
    remove: (namespace: string, key: string) => {
      files.delete(`${namespace}/${key}`)
      return Promise.resolve()
    },
  }
  const endpoints: string[] = []
  let failing = false
  const local: ProviderAdminTemplate = {
    ...compatible,
    contribution: (route) => ({
      id: route.id,
      routes: [route],
      catalog: { entries: [] },
      connect: ({ route }) => {
        endpoints.push(route.baseUrl!)
        if (failing) return Promise.reject(new Error(`Bearer ${secret} https://secret/path`))
        return Promise.resolve({ entries: [{ id: `model-${route.id}` }] })
      },
    }),
  }
  const store = {
    read: () => Promise.resolve(structuredClone(config)),
    write: (next: ProviderConfig) => {
      config = structuredClone(next)
      return Promise.resolve()
    },
  }
  const newAdmin = () =>
    providerAdmin({
      store,
      templates: [local],
      cache,
      models: managedModelService({
        cache,
        transport: { send: () => Promise.reject(new Error("unexpected")) },
      }),
    })
  const admin = newAdmin()
  await admin.create({
    id: "one",
    template: "openai-compatible",
    baseUrl: "http://localhost:8001/v1",
  })
  await admin.create({
    id: "two",
    template: "openai-compatible",
    baseUrl: "http://localhost:8002/v1",
  })
  assertEquals(endpoints, ["http://localhost:8001/v1", "http://localhost:8002/v1"])
  await admin.setDefault({ provider: "one", model: "model-one" })
  const restarted = newAdmin()
  const list = await restarted.list()
  assertEquals(list.routes.map((route) => route.readiness.state), ["ready", "ready"])
  assertEquals(list.default, { provider: "one", model: "model-one" })
  failing = true
  assertEquals((await restarted.connect("one")).readiness.state, "connect_failed")
  assertEquals(
    new TextDecoder().decode(files.get("providers/one/connect-error.json")),
    '{"version":1,"state":"connect_failed"}',
  )
  const afterFailure = await newAdmin().list()
  assertEquals(afterFailure.routes.map((route) => route.readiness.state), [
    "connect_failed",
    "ready",
  ])
  assertEquals(afterFailure.routes[0]?.models[0]?.ref.model, "model-one")
  assertEquals(afterFailure.routes[0]?.connect?.error, "Provider connection failed")
  assertEquals(afterFailure.default, { provider: "one", model: "model-one" })
  assertEquals(JSON.stringify(afterFailure).includes(secret), false)
  assertEquals(
    JSON.stringify([...files.values()].map((bytes) => new TextDecoder().decode(bytes)))
      .includes(secret),
    false,
  )
  failing = false
  assertEquals((await newAdmin().connect("one")).readiness.state, "ready")
  assertEquals(files.has("providers/one/connect-error.json"), false)
  failing = true
  await restarted.connect("one")
  await restarted.update("one", { baseUrl: "http://localhost:8003/v1" }, { connect: false })
  assertEquals((await restarted.list()).routes.map((route) => route.readiness.state), [
    "no_catalog",
    "ready",
  ])
  assertEquals((await newAdmin().list()).default, { provider: "one", model: "model-one" })
  assertEquals(files.has("providers/one/connect-error.json"), false)
  await restarted.connect("one")
  await restarted.remove("one")
  assertEquals(files.has("providers/one/connect-error.json"), false)
  // El alta debe descartar incluso un archivo huérfano de una ruta anterior.
  files.set(
    "providers/one/connect-error.json",
    new TextEncoder().encode(
      '{"version":1,"state":"connect_failed"}',
    ),
  )
  await restarted.create({
    id: "one",
    template: "openai-compatible",
    baseUrl: "http://localhost:8004/v1",
  }, { connect: false })
  assertEquals(files.has("providers/one/connect-error.json"), false)
  assertEquals((await newAdmin().list()).routes[1]?.readiness.state, "no_catalog")
})

Deno.test("errores de schema seguros conservan ruta y motivo", async () => {
  const h = setup()
  const error = await assertRejects(() =>
    h.admin.create({
      id: "local",
      template: "openai-compatible",
      baseUrl: "http://localhost/v1",
      headers: { [secret]: 42 } as unknown as Record<string, string>,
    })
  ) as Error
  assertStringIncludes(error.message, "$.routes[0].headers")
  assertStringIncludes(error.message, "must be a safe string")
  assertEquals(error.message.includes(secret), false)
  const models = {
    models: { providers: () => [], connect: undefined },
    replace: () => Promise.resolve(),
    hydrate: () => Promise.resolve(),
  }
  const admin = providerAdmin({
    store: {
      read: () => Promise.resolve().then(() => parseProviderConfig("{")),
      write: () => Promise.resolve(),
    },
    templates: [template],
    models,
  })
  const parseError = await assertRejects(() => admin.list()) as Error
  assertStringIncludes(parseError.message, "invalid JSON")
})

Deno.test("caché corrupta nunca se refleja y errores de I/O son sanitizados", async () => {
  const config: ProviderConfig = { version: 1, routes: [{ id: "openai", template: "openai" }] }
  let bytes: Uint8Array | undefined
  let failure: "read" | "write" | "remove" | undefined
  let connectFails = true
  const cache = {
    read: () => failure === "read" ? Promise.reject(new Error(secret)) : Promise.resolve(bytes),
    write: (_namespace: string, _key: string, value: Uint8Array) => {
      if (failure === "write") return Promise.reject(new Error(secret))
      bytes = value
      return Promise.resolve()
    },
    remove: () => {
      if (failure === "remove") return Promise.reject(new Error(secret))
      bytes = undefined
      return Promise.resolve()
    },
  }
  const makeAdmin = () =>
    providerAdmin({
      store: { read: () => Promise.resolve(config), write: () => Promise.resolve() },
      templates: [template],
      cache,
      models: {
        models: {
          providers: () => [{
            route: "openai",
            dialect: "openai-auto",
            source: "connected" as const,
            models: [{ ref: { provider: "openai", model: "cached" } }],
          }],
          connect: () =>
            connectFails ? Promise.reject(new Error(secret)) : Promise.resolve({
              provider: "openai",
              hash: "hash",
              added: [],
              changed: [],
              removed: [],
            }),
        },
        replace: () => Promise.resolve(),
        hydrate: () => Promise.resolve(),
      },
    })
  for (
    const corrupt of [
      "{",
      "null",
      "[]",
      `{"version":1,"state":"${secret}"}`,
      `{"version":1,"state":"connect_failed","error":"${secret}"}`,
      '{"version":2,"state":"connect_failed"}',
    ]
  ) {
    bytes = new TextEncoder().encode(corrupt)
    const view = await makeAdmin().list()
    assertEquals(view.routes[0]?.readiness.state, "ready")
    assertEquals(JSON.stringify(view).includes(secret), false)
  }
  bytes = new Uint8Array([0xff])
  assertEquals((await makeAdmin().list()).routes[0]?.readiness.state, "ready")
  bytes = undefined
  failure = "read"
  const readError = await assertRejects(() => makeAdmin().list()) as Error
  assertEquals(readError.message, "Unable to read provider connection status")
  failure = undefined
  const admin = makeAdmin()
  await admin.list()
  failure = "write"
  const writeError = await assertRejects(() => admin.connect("openai")) as Error
  assertEquals(writeError.message, "Unable to save provider connection status")
  assertEquals((await admin.list()).routes[0]?.readiness.state, "connect_failed")
  failure = undefined
  await admin.connect("openai")
  connectFails = false
  failure = "remove"
  const removeError = await assertRejects(() => admin.connect("openai")) as Error
  assertEquals(removeError.message, "Unable to clear provider connection status")
  assertEquals((await admin.list()).routes[0]?.readiness.state, "connect_failed")
  failure = undefined
  assertEquals((await admin.connect("openai")).readiness.state, "ready")
})

Deno.test("sin servicio de credenciales la ruta declarada queda unknown", async () => {
  const h = setup()
  const config: ProviderConfig = {
    version: 1,
    routes: [{ id: "openai", template: "openai", credential: { store: "openai" } }],
  }
  const models = {
    models: { providers: () => [], connect: undefined },
    replace: () => Promise.resolve(),
    hydrate: () => Promise.resolve(),
  }
  const admin = providerAdmin({
    store: { read: () => Promise.resolve(config), write: () => Promise.resolve() },
    templates: [template],
    models,
  })
  assertEquals((await admin.list()).routes[0]?.readiness.state, "unknown")
  assertEquals(h.writes, 0)
})
