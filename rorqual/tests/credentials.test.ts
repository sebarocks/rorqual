/**
 * Credenciales (M0c; D278, D281): orden de resolución, estado sin valor y almacén atómico.
 *
 * El filesystem es en memoria y el almacén es el mismo que usa un host, así que las pruebas cubren
 * la costura completa: referencia → almacén/archivo/entorno → transporte. Ninguna prueba imprime ni
 * compara el secreto en la salida pública.
 */
import { assertEquals, assertRejects } from "@std/assert"
import {
  type CredentialFileSystem,
  credentialService,
  fileCredentialStore,
  llmTransport,
  type RoutePreset,
  type TransportAudit,
} from "../mod.ts"
import type { HarnessError } from "../src/errors.ts"

/** Filesystem de credenciales en memoria: el contenido y el fallo de publicación son observables. */
function memoryCredentialFileSystem(options: { readonly failWrite?: boolean } = {}) {
  const files = new Map<string, string>()
  const port: CredentialFileSystem & { readonly files: Map<string, string> } = {
    files,
    ensureDirectory: () => Promise.resolve(),
    readTextFile: (path) => Promise.resolve(files.get(path)),
    writePrivateFile: (path, content) => {
      if (options.failWrite === true) return Promise.reject(new Error("disk full"))
      files.set(path, content)
      return Promise.resolve()
    },
    remove: (path) => Promise.resolve(void files.delete(path)),
  }
  return port
}

const STORE_PATH = "/home/test/.rorqual/credentials.json"

function fixture() {
  const fileSystem = memoryCredentialFileSystem()
  return {
    fileSystem,
    store: fileCredentialStore({ path: STORE_PATH, fileSystem }),
    service: (
      options: {
        readonly environment?: Readonly<Record<string, string | undefined>>
        readonly fileSystem?: CredentialFileSystem
        readonly withStore?: boolean
      } = {},
    ) =>
      credentialService({
        ...(options.withStore === false ? {} : {
          store: fileCredentialStore({
            path: STORE_PATH,
            fileSystem: options.fileSystem ?? fileSystem,
          }),
        }),
        fileSystem: options.fileSystem ?? fileSystem,
        environment: options.environment ?? {},
      }),
  }
}

Deno.test("credenciales: el orden es almacén, archivo y entorno", async () => {
  const { fileSystem, service } = fixture()
  fileSystem.files.set(STORE_PATH, JSON.stringify({ fake: "desde-almacen" }))
  fileSystem.files.set("/run/secrets/fake.json", JSON.stringify({ token: "desde-archivo" }))
  const credentials = service({ environment: { FAKE_TOKEN: "desde-entorno" } })
  const ref = {
    store: "fake",
    file: { path: "/run/secrets/fake.json", key: "token" },
    env: ["FAKE_TOKEN"],
  } as const

  assertEquals(await credentials.resolve(ref), "desde-almacen")
  assertEquals((await credentials.status(ref)).source, "store")

  fileSystem.files.delete(STORE_PATH)
  assertEquals(await credentials.resolve(ref), "desde-archivo")
  assertEquals((await credentials.status(ref)).source, "file")

  fileSystem.files.delete("/run/secrets/fake.json")
  assertEquals(await credentials.resolve(ref), "desde-entorno")
  assertEquals((await credentials.status(ref)).source, "env")
})

Deno.test("credenciales: un valor vacío cuenta como ausente y el entorno respeta el orden", async () => {
  const { fileSystem, service } = fixture()
  fileSystem.files.set(STORE_PATH, JSON.stringify({ fake: "   " }))
  const credentials = service({
    environment: { EMPTY: "", SECOND: "segunda", THIRD: "tercera" },
  })
  assertEquals(
    await credentials.resolve({ store: "fake", env: ["EMPTY", "SECOND", "THIRD"] }),
    "segunda",
  )
  const empty = await credentials.status({ store: "fake", env: [] })
  assertEquals(empty.configured, false)
  assertEquals(empty.writable, true)
})

Deno.test("credenciales: login guarda y logout borra sin pisar otras entradas", async () => {
  const fileSystem = memoryCredentialFileSystem()
  fileSystem.files.set(STORE_PATH, JSON.stringify({ other: "otro" }))
  const store = fileCredentialStore({ path: STORE_PATH, fileSystem })
  await store.write("fake", "secreto")
  assertEquals(JSON.parse(fileSystem.files.get(STORE_PATH) ?? "{}"), {
    other: "otro",
    fake: "secreto",
  })
  assertEquals(await store.read("fake"), "secreto")

  await store.remove("fake")
  assertEquals(JSON.parse(fileSystem.files.get(STORE_PATH) ?? "{}"), { other: "otro" })
  await store.remove("inexistente")
  assertEquals(await store.read("fake"), undefined)
})

Deno.test("credenciales: un almacén corrupto falla cerrado y no se interpreta como vacío", async () => {
  const fileSystem = memoryCredentialFileSystem()
  fileSystem.files.set(STORE_PATH, "no es json")
  const store = fileCredentialStore({ path: STORE_PATH, fileSystem })
  const read = await assertRejects(() => store.read("fake"))
  assertEquals((read as HarnessError).code, "invalid_input")
  const write = await assertRejects(() => store.write("fake", "secreto"))
  assertEquals((write as HarnessError).code, "invalid_input")
})

Deno.test("credenciales: un fallo de escritura deja el almacén anterior intacto", async () => {
  const fileSystem = memoryCredentialFileSystem({ failWrite: true })
  fileSystem.files.set(STORE_PATH, JSON.stringify({ fake: "viejo" }))
  const store = fileCredentialStore({ path: STORE_PATH, fileSystem })
  await assertRejects(() => store.write("fake", "nuevo"))
  assertEquals(JSON.parse(fileSystem.files.get(STORE_PATH) ?? "{}"), { fake: "viejo" })
})

Deno.test("credenciales: un despliegue sin almacén falla al guardar y no es escribible", async () => {
  const { service } = fixture()
  const credentials = service({ withStore: false })
  const status = await credentials.status({ store: "fake", env: ["FAKE_TOKEN"] })
  assertEquals(status.configured, false)
  assertEquals(status.writable, false)
  const error = await assertRejects(() => credentials.save("fake", "secreto"))
  assertEquals((error as HarnessError).code, "not_implemented")
})

Deno.test("credenciales: el transporte sale con el almacén y el entorno vacío", async () => {
  const { fileSystem, service } = fixture()
  fileSystem.files.set(STORE_PATH, JSON.stringify({ fake: "token-guardado" }))
  const credentials = service()
  const route: RoutePreset = {
    id: "fake",
    dialect: "fake",
    baseUrl: "https://api.fake.test/v1",
    credential: { store: "fake", env: ["FAKE_TOKEN"] },
  }
  const seen: { authorization?: string } = {}
  const audits: TransportAudit[] = []
  const transport = llmTransport({
    fetch: (_input, init) => {
      seen.authorization = new Headers(init?.headers).get("authorization") ?? undefined
      return Promise.resolve(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      )
    },
    credential: (ref) => credentials.resolve(ref),
    audit: (line) => void audits.push(line),
  })
  const response = await transport.send({
    route,
    url: "https://api.fake.test/v1/chat",
    framing: "json",
    method: "POST",
    body: "{}",
  })
  assertEquals(response.status, 200)
  assertEquals(seen.authorization, "Bearer token-guardado")
  assertEquals(audits, [{ route: "fake", origin: "https://api.fake.test", status: 200 }])
})

Deno.test("credenciales: sin ninguna fuente el transporte nombra almacén y variables", async () => {
  const { service } = fixture()
  const credentials = service()
  const transport = llmTransport({
    fetch: () => Promise.reject(new Error("no debe salir")),
    credential: (ref) => credentials.resolve(ref),
  })
  const route: RoutePreset = {
    id: "fake",
    dialect: "fake",
    baseUrl: "https://api.fake.test",
    credential: { store: "fake", env: ["FAKE_TOKEN", "OTHER_TOKEN"] },
  }
  const error = await assertRejects(() =>
    transport.send({
      route,
      url: "https://api.fake.test/chat",
      framing: "json",
    })
  )
  assertEquals((error as HarnessError).code, "missing_credential")
  const message = (error as Error).message
  assertEquals(message.includes('store "fake"'), true)
  assertEquals(message.includes("$FAKE_TOKEN"), true)
  assertEquals(message.includes("$OTHER_TOKEN"), true)
})
