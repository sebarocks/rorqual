// Los fakes cumplen contratos asíncronos sin realizar I/O.
// deno-lint-ignore-file require-await
import { assertEquals, assertRejects, assertStringIncludes } from "@std/assert"
import type { ModelInfo, ModelRef, ProviderCatalogInfo, RoutePreset } from "@rorqual/harness"
import { providerAdmin, type ProviderAdminModels } from "../../rorqual/src/provider-admin.ts"
import type { ProviderConfig } from "../../rorqual/src/provider-config.ts"
import type {
  ProviderAdmin,
  ProviderAdminRoute,
  ProviderDetection,
} from "../../rorqual/src/provider-admin.ts"
import type { ProviderRouteConfig } from "../../rorqual/src/provider-config.ts"
import { type ProviderConfigPorts, runProviderConfig } from "../src/modes/config.ts"

function fakeAdmin(detected: readonly ProviderDetection[] = []) {
  const routes: ProviderAdminRoute[] = []
  const calls: string[] = []
  let selected: ModelRef | undefined
  let completed = 0
  let password: string | undefined
  const project = (route: ProviderRouteConfig): ProviderAdminRoute => ({
    id: route.id,
    template: route.template,
    dialect: "openai-auto",
    baseUrl: route.baseUrl,
    credential: { required: !!route.credential, configured: true, writable: true },
    readiness: { state: "ready", issues: [] },
    source: "connected",
    models: [{ ref: { provider: route.id, model: "discovered" } }],
  })
  const get = (id: string) => {
    const route = routes.find((r) => r.id === id)
    if (!route) throw new Error("not found")
    return route
  }
  const admin: ProviderAdmin = {
    async list() {
      return {
        routes,
        templates: [{ id: "openai-compatible", dialect: "openai-auto" }, {
          id: "openai",
          dialect: "openai-auto",
        }],
        default: selected,
      }
    },
    async detect() {
      return detected
    },
    async autoDetect() {
      throw new Error("not used")
    },
    async create(route, options) {
      calls.push(`create:${route.id}:${options?.importEnv ?? ""}:${options?.connect}`)
      const result = project(route)
      routes.push(result)
      return result
    },
    async update(id, patch, options) {
      calls.push(`update:${id}:${Object.keys(patch).join(",")}:${options?.connect}`)
      return get(id)
    },
    async remove(id) {
      calls.push(`remove:${id}`)
      const index = routes.findIndex((r) => r.id === id)
      if (index < 0) throw new Error("not found")
      routes.splice(index, 1)
      if (selected?.provider === id) selected = undefined
    },
    async connect(id) {
      calls.push(`connect:${id}`)
      return get(id)
    },
    async setDefault(ref) {
      calls.push(`default:${ref?.provider ?? "none"}`)
      selected = ref
    },
    async login(id, secret) {
      calls.push(`login:${id}`)
      password = secret
      return get(id)
    },
    async logout(id) {
      calls.push(`logout:${id}`)
      return get(id)
    },
    async complete() {
      calls.push("complete")
      completed++
    },
  }
  return {
    admin,
    calls,
    routes,
    get selected() {
      return selected
    },
    get completed() {
      return completed
    },
    get password() {
      return password
    },
  }
}

function pipe(lines: readonly string[]) {
  const output: string[] = []
  const ports: ProviderConfigPorts = {
    home: "/home/fake",
    output: (line) => output.push(line),
    diagnostics: (line) => output.push(line),
    stdin: async function* () {
      yield* lines
    },
  }
  return { ports, output }
}

Deno.test("config exige home antes de consultar el admin o la entrada", async () => {
  const fake = fakeAdmin()
  let read = false
  const { ports } = pipe([])
  await assertRejects(
    () =>
      runProviderConfig(fake.admin, {
        ...ports,
        home: "",
        stdin: () => {
          read = true
          throw new Error()
        },
      }),
    Error,
    '"home"',
  )
  assertEquals(read, false)
  assertEquals(fake.calls, [])
})

Deno.test("config propone detección sin escritura silenciosa e importa solo con confirmación", async () => {
  const detection: ProviderDetection[] = [
    {
      template: "openai",
      credentialEnv: "OPENAI_API_KEY",
      configured: false,
      baseUrl: "https://example.test",
    },
    { template: "google", credentialEnv: "GOOGLE_API_KEY", configured: true },
  ]
  const fake = fakeAdmin(detection)
  const { ports, output } = pipe(["sí", "salir"])
  await runProviderConfig(fake.admin, ports)
  assertEquals(fake.calls, ["create:openai:OPENAI_API_KEY:true"])
  assertStringIncludes(output.join("\n"), "ya configurado")
  assertEquals(fake.completed, 0)
  const skipped = fakeAdmin(detection)
  await runProviderConfig(skipped.admin, pipe(["no", "salir"]).ports)
  assertEquals(skipped.calls, [])
})

Deno.test("config con stdin falso crea dos rutas, elige default y relee estado", async () => {
  const fake = fakeAdmin()
  const lines = [
    "alta",
    "casa",
    "openai-compatible",
    "https://casa.test/v1",
    "",
    "alta",
    "taller",
    "openai-compatible",
    "https://taller.test/v1",
    "clave",
    "default",
    "2",
    "estado",
    "salir",
  ]
  const first = pipe(lines)
  await runProviderConfig(fake.admin, first.ports)
  assertEquals(fake.calls, [
    "create:casa::true",
    "create:taller::true",
    "default:taller",
  ])
  assertEquals(fake.selected, { provider: "taller", model: "discovered" })
  const second = pipe(["salir"])
  await runProviderConfig(fake.admin, second.ports)
  assertStringIncludes(second.output.join("\n"), "taller/discovered")
  assertStringIncludes(second.output.join("\n"), "https://casa.test/v1")
})

Deno.test("config permite editar, reintentar, eliminar con confirmación y limpiar default", async () => {
  const fake = fakeAdmin()
  const { ports, output } = pipe([
    "alta",
    "casa",
    "openai-compatible",
    "https://casa.test/v1",
    "",
    "default",
    "",
    "editar",
    "casa",
    "headers",
    '{"x-test":"a"}',
    "retry",
    "casa",
    "baja",
    "casa",
    "no",
    "baja",
    "casa",
    "sí",
    "salir",
  ])
  await runProviderConfig(fake.admin, ports)
  assertEquals(fake.calls, [
    "create:casa::true",
    "default:casa",
    "update:casa:headers:true",
    "connect:casa",
    "remove:casa",
  ])
  assertStringIncludes(output.join("\n"), "Default eliminado")
})

Deno.test("config usa readSecret solo en terminal interactiva y nunca muestra el secreto ni errores", async () => {
  const fake = fakeAdmin()
  const answers = [
    "alta",
    "casa",
    "openai-compatible",
    "https://casa.test/v1",
    "casa",
    "login",
    "casa",
    "logout",
    "casa",
    "sí",
    "salir",
  ]
  const output: string[] = []
  const secret = "super-secret-value"
  await runProviderConfig(fake.admin, {
    home: "/home/fake",
    output: (line) => output.push(line),
    terminal: { interactive: true, facts: () => ({}), ask: async () => answers.shift() },
    readSecret: async () => secret,
  })
  assertEquals(fake.password, secret)
  assertEquals(fake.calls, ["create:casa::true", "login:casa", "logout:casa"])
  assertEquals(output.join("\n").includes(secret), false)
  const rejected = pipe(["login", "casa", "salir"])
  await runProviderConfig(fake.admin, {
    ...rejected.ports,
    readSecret: () => {
      throw new Error(secret)
    },
  })
  assertEquals(rejected.output.join("\n").includes(secret), false)
  assertEquals(fake.calls.filter((x) => x.startsWith("login:")).length, 1)
})

Deno.test("EOF cancela una acción incompleta y salir no marca onboarding", async () => {
  const fake = fakeAdmin()
  await runProviderConfig(fake.admin, pipe(["alta", "casa"]).ports)
  assertEquals(fake.calls, [])
  await runProviderConfig(fake.admin, pipe(["salir"]).ports)
  assertEquals(fake.completed, 0)
})

Deno.test("config integra administración real y recupera rutas y default al reiniciar", async () => {
  let saved: ProviderConfig = { version: 1, routes: [] }
  let active: readonly RoutePreset[] = []
  const snapshots = new Map<string, ProviderCatalogInfo>()
  const models: ProviderAdminModels = {
    models: {
      providers: () =>
        active.map((route) =>
          snapshots.get(route.id) ?? {
            route: route.id,
            dialect: route.dialect,
            source: "none" as const,
            models: [],
          }
        ),
      connect: async (id) => {
        const route = active.find((item) => item.id === id)!
        const model: ModelInfo = { ref: { provider: id, model: "live" } }
        snapshots.set(id, {
          route: id,
          dialect: route.dialect,
          source: "connected",
          models: [model],
        })
        return { provider: id, hash: "hash", added: ["live"], removed: [], changed: [] }
      },
    },
    replace: async ({ providers, invalidate }) => {
      active = providers.flatMap((item) => item.routes ?? [])
      for (const id of invalidate ?? []) snapshots.delete(id)
    },
    hydrate: async () => {},
  }
  const makeAdmin = () =>
    providerAdmin({
      store: {
        read: async () => structuredClone(saved),
        write: async (next) => {
          saved = structuredClone(next)
        },
      },
      templates: [{
        id: "openai-compatible",
        dialect: "openai-auto",
        credentialEnv: [],
        contribution: (route) => ({ id: route.id, routes: [route] }),
      }],
      models,
    })
  await runProviderConfig(
    makeAdmin(),
    pipe([
      "alta",
      "casa",
      "openai-compatible",
      "https://casa.test/v1",
      "",
      "alta",
      "taller",
      "openai-compatible",
      "https://taller.test/v1",
      "",
      "default",
      "2",
      "salir",
    ]).ports,
  )
  assertEquals(saved.routes.map((route) => route.baseUrl), [
    "https://casa.test/v1",
    "https://taller.test/v1",
  ])
  assertEquals(saved.default, { provider: "taller", model: "live" })
  const restarted = pipe(["salir"])
  await runProviderConfig(makeAdmin(), restarted.ports)
  assertStringIncludes(restarted.output.join("\n"), "Default: taller/live")
  assertStringIncludes(restarted.output.join("\n"), "casa/live")
})
