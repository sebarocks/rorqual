/** Integración del preflight y config a través de launch, sin red ni filesystem del host. */
import { assert, assertEquals, assertStringIncludes } from "@std/assert"
import { staticModels } from "@rorqual/harness"
import type {
  ModelRef,
  ProviderAdmin,
  ProviderAdminRoute,
  ProviderAdminView,
} from "@rorqual/harness"
import { launch } from "../src/launch.ts"
import { defaultModes } from "../src/modes/modes.ts"
import { PROVIDER_PREFLIGHT_MESSAGE } from "../src/provider-preflight.ts"
import { basePorts, scriptedStdin, scriptedTerminal } from "./support/fakes.ts"

const first = { provider: "alpha", model: "one" } as const
const second = { provider: "beta", model: "two" } as const
const alternate = { provider: "alpha", model: "other" } as const
const refs = [first, second, alternate]

function route(
  id: string,
  models: readonly ModelRef[],
  state: ProviderAdminRoute["readiness"]["state"] = "ready",
): ProviderAdminRoute {
  return {
    id,
    template: "openai-compatible",
    dialect: "fake",
    credential: { required: false, configured: true, writable: false },
    readiness: { state, issues: [] },
    source: "deployment",
    models: models.map((ref) => ({ ref })),
  }
}

function admin(view: ProviderAdminView): ProviderAdmin & { calls: string[] } {
  const calls: string[] = []
  const unexpected = () => {
    throw new Error("unexpected provider mutation")
  }
  return {
    calls,
    list: () => {
      calls.push("list")
      return Promise.resolve(view)
    },
    detect: () => {
      calls.push("detect")
      return Promise.resolve([])
    },
    autoDetect: unexpected,
    create: unexpected,
    update: unexpected,
    remove: unexpected,
    connect: unexpected,
    setDefault: unexpected,
    login: unexpected,
    logout: unexpected,
    complete: unexpected,
  }
}

function models(defaultRef?: ModelRef) {
  return staticModels(
    refs.map((ref) => ({
      ref,
      llm: {
        complete: () => Promise.resolve({ content: `answer from ${ref.provider}/${ref.model}` }),
      },
    })),
    defaultRef === undefined ? {} : { default: defaultRef },
  )
}

function view(routes: readonly ProviderAdminRoute[], defaultRef?: ModelRef): ProviderAdminView {
  return { routes, templates: [], ...(defaultRef === undefined ? {} : { default: defaultRef }) }
}

const readyRoutes = [route("alpha", [first, alternate]), route("beta", [second])]
const registry = defaultModes()
const profiles = {
  read: () => Promise.resolve('{"v":2,"plugins":[{"id":"minimal"}]}'),
  list: () => Promise.resolve(["dev"]),
}
const noDriver = () => {
  throw new Error("driver must not run")
}

Deno.test("launch: ask, repl y serve rechazan defaults ausentes, no listos o fuera de catálogo antes de montar", async () => {
  const cases = [
    { name: "sin default", defaultRef: undefined, routes: readyRoutes },
    { name: "ruta ausente", defaultRef: first, routes: [route("beta", [second])] },
    {
      name: "credencial ausente",
      defaultRef: first,
      routes: [route("alpha", [first], "missing_credential")],
    },
    { name: "catálogo vacío", defaultRef: first, routes: [route("alpha", [])] },
    { name: "modelo ausente", defaultRef: first, routes: [route("alpha", [alternate])] },
    {
      name: "conexión fallida",
      defaultRef: first,
      routes: [route("alpha", [first], "connect_failed")],
    },
  ]
  for (const mode of ["ask", "repl", "serve"]) {
    for (const item of cases) {
      const diagnostics: string[] = []
      const ports = basePorts({ diagnostics: (line) => diagnostics.push(line) })
      const providerAdmin = admin(view(item.routes, item.defaultRef))
      let built = 0
      const code = await launch({
        host: "test",
        version: "1",
        registry,
        profiles,
        argv: [mode],
        ports,
        root: {
          models: models(item.defaultRef),
          providerAdmin,
          sessionCompositions: [{
            name: "minimal",
            description: "test",
            build: () => {
              built++
              return []
            },
          }],
        },
        driver: noDriver,
      })
      assertEquals(code, 1, `${mode}: ${item.name}`)
      assertEquals(diagnostics, [`test: ${PROVIDER_PREFLIGHT_MESSAGE}`], `${mode}: ${item.name}`)
      assertEquals(ports.lines, [])
      assertEquals(built, 0)
      assertEquals(providerAdmin.calls, item.defaultRef === undefined ? ["list"] : ["list", "list"])
    }
  }
})

Deno.test("launch: default y flags válidos se verifican contra la ruta y pasan al driver", async () => {
  const scenarios = [
    { args: [], defaultRef: first, expected: undefined },
    { args: ["--provider", "beta", "--model", "two"], defaultRef: first, expected: second },
    { args: ["--provider", "beta", "--model", "two"], defaultRef: undefined, expected: second },
    { args: ["--model", "other"], defaultRef: first, expected: alternate },
  ]
  for (const mode of ["ask", "repl", "serve", "acp"]) {
    for (const scenario of scenarios) {
      const diagnostics: string[] = []
      const ports = basePorts({
        terminal: scriptedTerminal([]),
        stdin: scriptedStdin([]),
        serve: null,
        diagnostics: (line) => diagnostics.push(line),
      })
      // Evita avisos del perfil implícito sin introducir un perfil de composición distinta.
      const localProfiles = {
        read: () => Promise.resolve('{"v":2,"plugins":[{"id":"minimal"}]}'),
        list: () => Promise.resolve(["dev"]),
      }
      let called = false
      const code = await launch({
        host: "test",
        version: "1",
        registry,
        profiles: localProfiles,
        argv: [mode, ...scenario.args],
        ports,
        root: {
          models: models(scenario.defaultRef),
          providerAdmin: admin(view(readyRoutes, scenario.defaultRef)),
        },
        driver: (handle) => {
          called = true
          assertEquals(handle.selection.root.llm, scenario.expected)
          return Promise.resolve()
        },
      })
      assertEquals(code, 0, `${mode}: ${scenario.args.join(" ")}`)
      assert(called)
      if (mode === "serve") assertStringIncludes(ports.lines.join("\n"), "Rorqual HTTP token:")
      else assertEquals(ports.lines, [])
      assertEquals(diagnostics, [])
    }
  }
})

Deno.test("launch: flags no evitan readiness ni catálogo, incluso con default válido", async () => {
  for (const mode of ["ask", "repl", "serve"]) {
    for (const [provider, model] of [["beta", "two"], ["alpha", "missing"], ["missing", "one"]]) {
      const diagnostics: string[] = []
      const ports = basePorts({ diagnostics: (line) => diagnostics.push(line) })
      const providerAdmin = admin(
        view([route("alpha", [first]), route("beta", [second], "no_catalog")], first),
      )
      const code = await launch({
        host: "test",
        version: "1",
        registry,
        profiles,
        ports,
        argv: [mode, "--provider", provider!, "--model", model!],
        root: { models: models(first), providerAdmin },
        driver: noDriver,
      })
      assertEquals(code, 1)
      assertEquals(diagnostics, [`test: ${PROVIDER_PREFLIGHT_MESSAGE}`])
      assertEquals(ports.lines, [])
    }
  }
})

Deno.test("launch ACP: preflight difiere el fallo hasta session/new y stdout solo contiene JSON-RPC", async () => {
  const diagnostics: string[] = []
  const frames = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: 1 } },
    { jsonrpc: "2.0", id: 2, method: "session/new", params: { cwd: "/workspace", mcpServers: [] } },
  ]
  const ports = basePorts({
    stdin: scriptedStdin(frames.map((frame) => JSON.stringify(frame))),
    diagnostics: (line) => diagnostics.push(line),
  })
  const code = await launch({
    host: "test",
    version: "1",
    registry,
    profiles: {
      read: () => Promise.resolve('{"v":2,"plugins":[{"id":"minimal"}]}'),
      list: () => Promise.resolve(["dev"]),
    },
    ports,
    argv: ["acp"],
    root: { models: models(), providerAdmin: admin(view([])) },
    driver: async (handle) => {
      await handle.start?.()
    },
  })
  assertEquals(code, 1)
  const output = ports.lines.map((line) => JSON.parse(line))
  assertEquals(output.length, 2)
  assertEquals(output.map((frame) => frame.jsonrpc), ["2.0", "2.0"])
  assertEquals(output.find((frame) => frame.id === 1)?.result?.protocolVersion, 1)
  assertEquals(output.find((frame) => frame.id === 2)?.error, {
    code: -32603,
    message: PROVIDER_PREFLIGHT_MESSAGE,
  })
  assertEquals(diagnostics, [PROVIDER_PREFLIGHT_MESSAGE])
})

Deno.test("launch ACP: flags de ruta no lista fallan por JSON-RPC aun sin diagnostics", async () => {
  const ports = basePorts({
    stdin: scriptedStdin([
      JSON.stringify({ jsonrpc: "2.0", id: "request", method: "session/prompt", params: {} }),
    ]),
  })
  const code = await launch({
    host: "test",
    version: "1",
    registry,
    profiles,
    ports,
    argv: ["acp", "--provider", "beta", "--model", "two"],
    root: {
      models: models(first),
      providerAdmin: admin(view([
        route("alpha", [first]),
        route("beta", [second], "missing_credential"),
      ], first)),
    },
    driver: async (handle) => {
      await handle.start?.()
    },
  })
  assertEquals(code, 1)
  assertEquals(ports.lines.map((line) => JSON.parse(line)), [{
    jsonrpc: "2.0",
    id: "request",
    error: { code: -32603, message: PROVIDER_PREFLIGHT_MESSAGE },
  }])
})

Deno.test("launch: sin providerAdmin conserva compatibilidad y permite componer", async () => {
  let called = false
  const ports = basePorts({ serve: null })
  const code = await launch({
    host: "test",
    version: "1",
    registry,
    ports,
    argv: ["serve"],
    root: { models: models() },
    driver: () => {
      called = true
      return Promise.resolve()
    },
  })
  assertEquals(code, 0)
  assert(called)
})

Deno.test("launch config: administra sin montar composición ni invocar driver", async () => {
  const diagnostics: string[] = []
  const ports = basePorts({
    stdin: scriptedStdin(["1", "0"]),
    diagnostics: (line) => diagnostics.push(line),
  })
  const providerAdmin = admin(view([]))
  let built = 0
  const code = await launch({
    host: "test",
    version: "1",
    registry,
    argv: ["config"],
    ports,
    root: {
      models: models(),
      providerAdmin,
      sessionCompositions: [{
        name: "minimal",
        description: "test",
        build: () => {
          built++
          throw new Error("must not build")
        },
      }],
    },
    driver: noDriver,
  })
  assertEquals(code, 0)
  assertEquals(built, 0)
  assert(providerAdmin.calls.includes("detect"))
  assertStringIncludes(ports.lines.join("\n"), "Estado de proveedores")
  assertEquals(diagnostics, [])
})

Deno.test("launch config: informa cuando falta administración", async () => {
  const diagnostics: string[] = []
  const ports = basePorts({ diagnostics: (line) => diagnostics.push(line) })
  const code = await launch({
    host: "test",
    version: "1",
    registry,
    argv: ["config"],
    ports,
    root: { models: models() },
    driver: noDriver,
  })
  assertEquals(code, 1)
  assertEquals(diagnostics, ["test: provider administration is unavailable"])
  assertEquals(ports.lines, [])
})

Deno.test("launch ask: el modelo explícito se utiliza con y sin default", async () => {
  for (const defaultRef of [first, undefined]) {
    const diagnostics: string[] = []
    const ports = basePorts({
      terminal: scriptedTerminal(["hola"]),
      diagnostics: (line) => diagnostics.push(line),
    })
    const code = await launch({
      host: "test",
      version: "1",
      registry,
      argv: ["ask", "--provider", "beta", "--model", "two"],
      ports,
      root: { models: models(defaultRef), providerAdmin: admin(view(readyRoutes, defaultRef)) },
      driver: async (handle) => {
        await handle.start?.()
      },
    })
    assertEquals(code, 0)
    assertEquals(diagnostics, [])
    assertEquals(ports.lines, ["answer from beta/two"])
  }
})
