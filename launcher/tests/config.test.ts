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
    credential: {
      required: route.credential !== undefined,
      configured: true,
      writable: true,
      ...(route.credential?.store === undefined ? {} : { store: route.credential.store }),
      ...(route.credential?.env === undefined ? {} : { env: route.credential.env }),
    },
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
        templates: [
          { id: "openai-compatible", dialect: "openai-auto", credentialEnv: [] },
          {
            id: "openai",
            dialect: "openai-auto",
            baseUrl: "https://api.openai.com",
            credentialStore: "openai",
            credentialEnv: ["OPENAI_API_KEY"],
          },
        ],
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

function terminal(lines: readonly string[]) {
  const answers = [...lines]
  return {
    interactive: true,
    facts: () => ({}),
    ask: async () => answers.shift(),
  }
}

/** Agrega una ruta `openai-compatible` sin credencial: menú 2, plantilla 1, id, URL, sin credencial. */
function addRoute(id: string, baseUrl: string): string[] {
  return ["2", "1", id, baseUrl, "2", ""]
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

Deno.test("config propone la detección con confirmación e importa solo lo aceptado", async () => {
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
  const accepted = pipe(["sí", "0"])
  await runProviderConfig(fake.admin, accepted.ports)
  assertEquals(fake.calls, ["create:openai:OPENAI_API_KEY:true"])
  assertStringIncludes(accepted.output.join("\n"), "ya configurado")
  assertEquals(fake.completed, 0)
  const skipped = fakeAdmin(detection)
  await runProviderConfig(skipped.admin, pipe(["no", "0"]).ports)
  assertEquals(skipped.calls, [])
})

Deno.test("config crea dos rutas desde el menú, elige default y relee estado", async () => {
  const fake = fakeAdmin()
  const lines = [
    ...addRoute("casa", "https://casa.test/v1"),
    ...addRoute("taller", "https://taller.test/v1"),
    "5", // Elegir modelo predeterminado
    "2", // segundo modelo: taller
    "0", // salir
  ]
  const first = pipe(lines)
  await runProviderConfig(fake.admin, first.ports)
  assertEquals(fake.calls, [
    "create:casa::false",
    "connect:casa",
    "create:taller::false",
    "connect:taller",
    "default:taller",
  ])
  assertEquals(fake.selected, { provider: "taller", model: "discovered" })
  assertStringIncludes(first.output.join("\n"), "Predeterminado: taller / discovered")
  const second = pipe(["1", "0"])
  await runProviderConfig(fake.admin, second.ports)
  assertStringIncludes(second.output.join("\n"), "casa · openai-compatible")
  assertStringIncludes(second.output.join("\n"), "Origen: https://casa.test/v1")
  assertStringIncludes(second.output.join("\n"), "Predeterminado: taller / discovered")
})

Deno.test("config edita, reintenta, elimina con confirmación y limpia el default", async () => {
  const fake = fakeAdmin()
  const { ports, output } = pipe([
    ...addRoute("casa", "https://casa.test/v1"),
    "5", // Elegir default: el único modelo se elige con Enter
    "",
    "3", // Editar
    "1", // casa
    "3", // Headers
    '{"x-test":"a"}',
    "4", // Probar conexión
    "1",
    "7", // Eliminar
    "1",
    "no",
    "7",
    "1",
    "sí",
    "0",
  ])
  await runProviderConfig(fake.admin, ports)
  assertEquals(fake.calls, [
    "create:casa::false",
    "connect:casa",
    "default:casa",
    "update:casa:headers:true",
    "connect:casa",
    "remove:casa",
  ])
  assertStringIncludes(output.join("\n"), "Predeterminado eliminado.")
})

Deno.test("config usa readSecret solo con terminal interactiva y nunca muestra el secreto", async () => {
  const fake = fakeAdmin()
  const secret = "super-secret-value"
  const answers = [
    "2",
    "1",
    "casa",
    "https://casa.test/v1",
    "1", // Escribir la credencial ahora
    "",
    "6", // Gestionar credenciales
    "1",
    "2", // Borrar la credencial
    "sí",
    "0",
  ]
  const output: string[] = []
  await runProviderConfig(fake.admin, {
    home: "/home/fake",
    output: (line) => output.push(line),
    terminal: terminal(answers),
    readSecret: async () => secret,
  })
  assertEquals(fake.password, secret)
  assertEquals(fake.calls, ["create:casa::false", "login:casa", "connect:casa", "logout:casa"])
  assertEquals(output.join("\n").includes(secret), false)

  // En una tubería no se compite con el lector de líneas: readSecret no se invoca.
  const piped = fakeAdmin()
  const rejected = pipe([...addRoute("casa", "https://casa.test/v1"), "6", "1", "1", "0"])
  await runProviderConfig(piped.admin, {
    ...rejected.ports,
    readSecret: () => {
      throw new Error(secret)
    },
  })
  assertStringIncludes(rejected.output.join("\n"), "terminal interactiva")
  assertEquals(rejected.output.join("\n").includes(secret), false)
  assertEquals(piped.calls.filter((call) => call.startsWith("login:")).length, 0)
})

Deno.test("config re-pregunta una opción inválida y salir no marca onboarding", async () => {
  const fake = fakeAdmin()
  const { ports, output } = pipe(["9", "0"])
  await runProviderConfig(fake.admin, ports)
  assertStringIncludes(output.join("\n"), "Opción no válida")
  assertEquals(fake.calls, [])
  assertEquals(fake.completed, 0)
})

Deno.test("EOF cancela una acción incompleta sin escribir", async () => {
  const fake = fakeAdmin()
  await runProviderConfig(fake.admin, pipe(["2", "1", "casa"]).ports)
  assertEquals(fake.calls, [])
  await runProviderConfig(fake.admin, pipe(["0"]).ports)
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
      ...addRoute("casa", "https://casa.test/v1"),
      ...addRoute("taller", "https://taller.test/v1"),
      "5",
      "2",
      "0",
    ]).ports,
  )
  assertEquals(saved.routes.map((route) => route.baseUrl), [
    "https://casa.test/v1",
    "https://taller.test/v1",
  ])
  assertEquals(saved.default, { provider: "taller", model: "live" })
  const restarted = pipe(["1", "0"])
  await runProviderConfig(makeAdmin(), restarted.ports)
  assertStringIncludes(restarted.output.join("\n"), "Predeterminado: taller / live")
  assertStringIncludes(restarted.output.join("\n"), "Modelo: live")
})
