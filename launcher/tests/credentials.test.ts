/**
 * Credenciales en la superficie (M0c; D281): `providers login`/`logout`, estado en `list` y
 * `--show`, y el almacén fuera del árbol.
 *
 * La ruta y el almacén son valores construidos en la prueba; el secreto nunca se imprime y el
 * entorno está vacío, que es el criterio de aceptación de la etapa.
 */
import { assertEquals } from "@std/assert"
import {
  credentialService,
  fileCredentialStore,
  type ModelService,
  modelService,
  type RoutePreset,
} from "@rorqual/harness"
import { launch } from "../src/launch.ts"
import { openAiModels } from "../src/providers.ts"
import type { LauncherPorts, RootOptions } from "../src/contracts.ts"
import { defaultModes } from "../src/modes/modes.ts"
import {
  basePorts,
  memoryCredentialFileSystem,
  rootOptions,
  scriptedStdin,
  scriptedTerminal,
} from "./support/fakes.ts"

const registry = defaultModes()
const STORE_PATH = "/home/tester/.rorqual/credentials.json"
const SECRET = "secreto-que-no-debe-imprimirse"

const ROUTE: RoutePreset = {
  id: "fake",
  dialect: "fake-chat",
  baseUrl: "https://api.fake.test",
  credential: { store: "fake", env: ["FAKE_TOKEN"] },
}

function models(route: RoutePreset = ROUTE): ModelService {
  return modelService({
    default: { provider: "fake", model: "a" },
    providers: [{
      id: "fake",
      routes: [route],
      dialects: [{
        id: "fake-chat",
        create: () => ({ complete: () => Promise.resolve({ content: "ok" }) }),
      }],
      catalog: { entries: [{ id: "a" }] },
    }],
  })
}

function fixture(
  options: {
    readonly route?: RoutePreset
    readonly environment?: Readonly<Record<string, string | undefined>>
    readonly withStore?: boolean
  } = {},
) {
  const fileSystem = memoryCredentialFileSystem()
  const credentials = credentialService({
    ...(options.withStore === false ? {} : {
      store: fileCredentialStore({ path: STORE_PATH, fileSystem }),
    }),
    fileSystem,
    environment: options.environment ?? {},
  })
  return {
    fileSystem,
    credentials,
    root: rootOptions({
      models: models(options.route),
      credentials,
    }),
  }
}

const unreachable = () => {
  throw new Error("the driver must not run")
}

async function run(
  argv: readonly string[],
  root: RootOptions,
  ports: LauncherPorts = basePorts(),
) {
  const code = await launch({
    host: "test",
    version: "0.1.0",
    registry,
    root,
    ports,
    argv,
    driver: unreachable,
  })
  return { code, text: (ports as LauncherPorts & { lines: string[] }).lines.join("\n") }
}

Deno.test("providers login: guarda sin eco y list lo informa sin mostrar el valor", async () => {
  const { root, fileSystem } = fixture()
  const login = await run(
    ["providers", "login", "fake"],
    root,
    basePorts({
      readSecret: () => Promise.resolve(SECRET),
    }),
  )
  assertEquals(login.code, 0)
  assertEquals(login.text.includes(`almacén "fake"`), true)
  assertEquals(login.text.includes(SECRET), false)
  assertEquals(JSON.parse(fileSystem.files.get(STORE_PATH) ?? "{}"), { fake: SECRET })

  const list = await run(["providers", "list"], root)
  assertEquals(list.code, 0)
  assertEquals(list.text.includes("credencial=configurada(almacén) escribible=sí"), true)
  assertEquals(list.text.includes(SECRET), false)
})

Deno.test("providers login: el entorno vacío no impide listar; la fuente es el almacén", async () => {
  const { root, fileSystem } = fixture({ environment: {} })
  fileSystem.files.set(STORE_PATH, JSON.stringify({ fake: SECRET }))
  const list = await run(["providers", "list"], root)
  assertEquals(list.text.includes("credencial=configurada(almacén)"), true)
  assertEquals(list.text.includes(SECRET), false)
})

Deno.test("providers list: una credencial de entorno se informa como tal", async () => {
  const { root } = fixture({ environment: { FAKE_TOKEN: SECRET } })
  const list = await run(["providers", "list"], root)
  assertEquals(list.text.includes("credencial=configurada(entorno) escribible=sí"), true)
  assertEquals(list.text.includes(SECRET), false)
})

Deno.test("providers list: sin credencial dice ausente y si el almacén es escribible", async () => {
  const { root } = fixture()
  const list = await run(["providers", "list"], root)
  assertEquals(list.text.includes("credencial=ausente escribible=sí"), true)

  const noStore = fixture({ withStore: false })
  const withoutStore = await run(["providers", "list"], noStore.root)
  assertEquals(withoutStore.text.includes("credencial=ausente escribible=no"), true)
})

Deno.test("providers logout: borra la entrada del almacén", async () => {
  const { root, fileSystem } = fixture()
  fileSystem.files.set(STORE_PATH, JSON.stringify({ fake: SECRET, otro: "otro" }))
  const logout = await run(["providers", "logout", "fake"], root)
  assertEquals(logout.code, 0)
  assertEquals(logout.text.includes(`credencial borrada para "fake"`), true)
  assertEquals(JSON.parse(fileSystem.files.get(STORE_PATH) ?? "{}"), { otro: "otro" })

  const list = await run(["providers", "list"], root)
  assertEquals(list.text.includes("credencial=ausente"), true)
})

Deno.test("providers login: sin puerto de lectura o sin almacén falla cerrado", async () => {
  const noReader = await run(["providers", "login", "fake"], fixture().root)
  assertEquals(noReader.code, 1)
  assertEquals(noReader.text.includes("read a secret without echo"), true)

  const noStore = fixture({ withStore: false })
  const withoutStore = await run(
    ["providers", "login", "fake"],
    noStore.root,
    basePorts({
      readSecret: () => Promise.resolve(SECRET),
    }),
  )
  assertEquals(withoutStore.code, 1)
  assertEquals(withoutStore.text.includes("has no credential store"), true)

  const routeWithoutStore: RoutePreset = {
    ...ROUTE,
    credential: { env: ["FAKE_TOKEN"] },
  }
  const envOnly = await run(
    ["providers", "login", "fake"],
    fixture({ route: routeWithoutStore }).root,
    basePorts({
      readSecret: () => Promise.resolve(SECRET),
    }),
  )
  assertEquals(envOnly.code, 1)
  assertEquals(envOnly.text.includes("does not accept a stored credential"), true)
})

Deno.test("providers login: un secreto vacío no guarda nada", async () => {
  const { root, fileSystem } = fixture()
  const empty = await run(
    ["providers", "login", "fake"],
    root,
    basePorts({
      readSecret: () => Promise.resolve("   "),
    }),
  )
  assertEquals(empty.code, 1)
  assertEquals(empty.text.includes("no credential was provided"), true)
  assertEquals(fileSystem.files.get(STORE_PATH), undefined)

  const cancelled = await run(
    ["providers", "login", "fake"],
    root,
    basePorts({
      readSecret: () => Promise.resolve(undefined),
    }),
  )
  assertEquals(cancelled.code, 1)
  assertEquals(fileSystem.files.get(STORE_PATH), undefined)
})

Deno.test("--show: publica la fuente de la credencial del modelo elegido", async () => {
  const { root, fileSystem } = fixture()
  fileSystem.files.set(STORE_PATH, JSON.stringify({ fake: SECRET }))
  const shown = await run(["--show", "repl"], root)
  assertEquals(shown.code, 0)
  assertEquals(shown.text.includes("credencial: configurada(almacén) escribible=sí"), true)
  assertEquals(shown.text.includes(SECRET), false)

  const json = await run(["--show", "repl", "--json"], root)
  const parsed = JSON.parse(json.text) as {
    credential: { configured: boolean; source: string; store?: string; writable: boolean }
  }
  assertEquals(parsed.credential, {
    configured: true,
    source: "store",
    store: "fake",
    writable: true,
  })
})

Deno.test("el almacén no es una key del árbol: un artefacto no puede resolverlo", async () => {
  const { root } = fixture()
  let seen: unknown = "not-run"
  const code = await launch({
    host: "test",
    version: "0.1.0",
    registry,
    root,
    ports: basePorts({ stdin: scriptedStdin([]), terminal: scriptedTerminal([]) }),
    argv: ["repl"],
    driver: (handle) => {
      seen = handle.ctx.get("credentials", false)
      // `models` sí está en el árbol: el árbol se montó y la ausencia no es un contexto vacío.
      assertEquals(handle.ctx.get("models") !== undefined, true)
      return Promise.resolve()
    },
  })
  assertEquals(code, 0)
  assertEquals(seen, undefined)
})

Deno.test("el puente de OpenAI usa la credencial resuelta y falla nombrando las fuentes", async () => {
  const seen: string[] = []
  const models = openAiModels({
    model: "gpt-test",
    resolveApiKey: () => Promise.resolve(SECRET),
    fetch: (_input, init) => {
      seen.push(new Headers(init?.headers).get("authorization") ?? "")
      return Promise.resolve(
        new Response(
          JSON.stringify({
            choices: [{ message: { role: "assistant", content: "hola" } }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      )
    },
  })
  const { llm } = models.resolve({ provider: "openai", model: "gpt-test" })
  const response = await llm.complete({ messages: [{ role: "user", content: "hola" }], tools: [] })
  assertEquals(response.content, "hola")
  assertEquals(seen, [`Bearer ${SECRET}`])

  const missing = openAiModels({
    model: "gpt-test",
    resolveApiKey: () => Promise.resolve(undefined),
    fetch: () => Promise.reject(new Error("no debe salir")),
  })
  const error = await missing.resolve({ provider: "openai", model: "gpt-test" }).llm.complete({
    messages: [{ role: "user", content: "hola" }],
    tools: [],
  }).then(() => undefined, (failure: unknown) => failure)
  assertEquals((error as { code?: string } | undefined)?.code, "missing_credential")
  assertEquals((error as Error).message.includes('store "openai"'), true)
  assertEquals((error as Error).message.includes("$OPENAI_API_KEY"), true)
})
