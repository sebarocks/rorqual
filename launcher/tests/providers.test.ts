/**
 * Superficie de proveedores (M0b): `providers list`, `providers connect` y `--show` con procedencia.
 *
 * El `models` es un valor construido en la prueba, así que el comando ejerce el mismo contrato que
 * un despliegue con plugins; el transporte es falso y `connect` no toca la red.
 */
import { assertEquals } from "@std/assert"
import {
  llmCache,
  type LlmTransport,
  type ModelCatalogEntry,
  modelService,
  type ProviderContribution,
  type RoutePreset,
} from "@rorqual/harness"
import { launch } from "../src/launch.ts"
import { defaultModes } from "../src/modes/modes.ts"
import { basePorts, memoryFileSystem, rootOptions } from "./support/fakes.ts"

const registry = defaultModes()
const A = { provider: "fake", model: "a" } as const
const B = { provider: "fake", model: "b" } as const

const ROUTE: RoutePreset = { id: "fake", dialect: "fake-chat", baseUrl: "https://api.fake.test" }

const TRANSPORT: LlmTransport = {
  send: () => Promise.reject(new Error("the launcher surface must not touch the network")),
}

const PINNED: readonly ModelCatalogEntry[] = [
  { id: "a", contextWindow: 100, provenance: { contextWindow: "fake@0.1.0" } },
  { id: "b", contextWindow: 200, provenance: { contextWindow: "models.dev@2026-11" } },
]

function contribution(
  connect?: () => Promise<{ entries: readonly ModelCatalogEntry[]; etag?: string }>,
): ProviderContribution {
  return {
    id: "fake",
    routes: [ROUTE],
    dialects: ["fake-chat", "chat"].map((id) => ({
      id,
      create: (context: { readonly info: { readonly catalogId?: string } }) => ({
        complete: () => Promise.resolve({ content: `ok:${context.info.catalogId}` }),
      }),
    })),
    catalog: {
      entries: PINNED,
      hash: "pinned-hash",
      // Un aviso del plugin al resolver un string exacto (M3): no es un error y `--show` lo publica.
      warnings: (model: string) => model === "b" ? ["modelo de prueba"] : [],
    },
    ...(connect === undefined ? {} : { connect }),
  }
}

function memoryCache() {
  return llmCache({
    root: "/home/test/providers",
    fileSystem: memoryFileSystem(),
    createTemp: () => "tmp",
  })
}

function options(
  overrides: { readonly cache?: ReturnType<typeof memoryCache>; readonly connect?: boolean } = {},
) {
  const next: readonly ModelCatalogEntry[] = [
    { id: "a", contextWindow: 300 },
    { id: "b", contextWindow: 200 },
    { id: "c" },
  ]
  return rootOptions({
    models: modelService({
      default: A,
      providers: [contribution(
        overrides.connect === false ? undefined : () => Promise.resolve({ entries: next }),
      )],
      transport: TRANSPORT,
      ...(overrides.cache === undefined ? { cache: memoryCache() } : { cache: overrides.cache }),
    }),
    transport: TRANSPORT,
    ...(overrides.cache === undefined ? { cache: memoryCache() } : { cache: overrides.cache }),
  })
}

const unreachable = () => {
  throw new Error("the driver must not run")
}

async function run(argv: readonly string[], root = options()) {
  const ports = basePorts()
  const code = await launch({
    host: "test",
    version: "0.1.0",
    registry,
    root,
    ports,
    argv,
    driver: unreachable,
  })
  return { code, text: ports.lines.join("\n"), lines: ports.lines }
}

Deno.test("providers list: publica ruta, dialecto, hash y modelos con procedencia", async () => {
  const { code, text } = await run(["providers", "list"])
  assertEquals(code, 0)
  assertEquals(text.includes("proveedores:"), true)
  assertEquals(text.includes("fake  dialecto=fake-chat origen=pinned hash=pinned-hash"), true)
  assertEquals(text.includes("a  contexto=100 (fake@0.1.0)"), true)
  assertEquals(text.includes("b  contexto=200 (models.dev@2026-11)"), true)
})

Deno.test("providers connect: muestra el diff y persiste el snapshot", async () => {
  const cache = memoryCache()
  const root = options({ cache })
  const { code, text } = await run(["providers", "connect", "fake"], root)
  assertEquals(code, 0)
  assertEquals(text.includes("conectado: fake (hash "), true)
  assertEquals(text.includes("nuevos: c"), true)
  assertEquals(text.includes("retirados: ninguno"), true)
  assertEquals(text.includes("cambios: a (contextWindow)"), true)
  assertEquals(await cache.read("providers", "fake/models.json") !== undefined, true)

  const listed = await run(["providers", "list"], root)
  assertEquals(listed.text.includes("origen=connected"), true)
  assertEquals(listed.text.includes("c  contexto=") === false, true)
})

Deno.test("providers connect: un fallo no escribe y sale con error", async () => {
  const cache = memoryCache()
  const root = rootOptions({
    models: modelService({
      default: A,
      providers: [contribution(() => Promise.reject(new Error("proveedor caído")))],
      transport: TRANSPORT,
      cache,
    }),
    transport: TRANSPORT,
    cache,
  })
  const { code, text } = await run(["providers", "connect", "fake"], root)
  assertEquals(code, 1)
  assertEquals(text.includes("proveedor caído"), true)
  assertEquals(await cache.read("providers", "fake/models.json"), undefined)
})

Deno.test("providers connect: una ruta sin connect falla cerrado", async () => {
  const { code, text } = await run(["providers", "connect", "fake"], options({ connect: false }))
  assertEquals(code, 1)
  assertEquals(text.includes("does not support connect"), true)
})

Deno.test("providers: un comando desconocido o sin id es error de uso", async () => {
  const unknown = await run(["providers", "borrar"])
  assertEquals(unknown.code, 2)
  const missing = await run(["providers", "connect"])
  assertEquals(missing.code, 2)
})

Deno.test("--show: publica la ref elegida, su origen y la procedencia por campo", async () => {
  const { code, text } = await run([
    "--show",
    "repl",
    "--provider",
    "fake",
    "--model",
    "b",
    "--dialect",
    "chat",
  ])
  assertEquals(code, 0)
  assertEquals(text.includes("modelo: fake:b (origen=argv dialecto=chat"), true)
  assertEquals(text.includes("contexto=200"), true)
  assertEquals(text.includes("hash=pinned-hash"), true)
  assertEquals(text.includes("procedencia: contextWindow=models.dev@2026-11"), true)
  assertEquals(text.includes("aviso: modelo de prueba"), true)
})

Deno.test("--show: sin flags usa el default del despliegue", async () => {
  const { text } = await run(["--show", "repl"])
  assertEquals(text.includes("modelo: fake:a (origen=default"), true)
})

Deno.test("--show --json: el modelo viaja como dato", async () => {
  const { code, text } = await run([
    "--show",
    "repl",
    "--json",
    "--provider",
    "fake",
    "--model",
    "b",
  ])
  assertEquals(code, 0)
  const parsed = JSON.parse(text) as {
    model: { ref: { provider: string; model: string }; source: string; provenance: unknown }
  }
  assertEquals(parsed.model.ref, B)
  assertEquals(parsed.model.source, "argv")
  assertEquals(parsed.model.provenance, { contextWindow: "models.dev@2026-11" })
})

Deno.test("--show: --model sin --provider toma el proveedor del default", async () => {
  const { code, text } = await run(["--show", "repl", "--model", "b"])
  assertEquals(code, 0)
  assertEquals(text.includes("modelo: fake:b (origen=argv"), true)
})

Deno.test("--show: --provider sin --model es error de uso", async () => {
  const { code, text } = await run(["--show", "repl", "--provider", "fake"])
  assertEquals(code, 2)
  assertEquals(text.includes("--provider requires --model"), true)
})

Deno.test("--show: una ref que no resuelve se publica con su error, no tumba la vista", async () => {
  const { code, text } = await run(["--show", "repl", "--model", "no-existe"])
  assertEquals(code, 0)
  assertEquals(text.includes("modelo: fake:no-existe"), true)
  assertEquals(text.includes("error:"), true)
})
