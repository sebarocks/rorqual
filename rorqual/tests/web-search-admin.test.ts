import { assert, assertEquals, assertRejects } from "@std/assert"
import { Context } from "../src/contracts.ts"
import {
  type CredentialFileSystem,
  credentialService,
  fileCredentialStore,
} from "../src/credentials.ts"
import { eventsComponent } from "../src/events.ts"
import { HarnessError, HarnessErrorCode } from "../src/errors.ts"
import { homeLayout } from "../src/home.ts"
import { migrateHome } from "../src/home-migrate.ts"
import { toolsProvider } from "../mod.ts"
import { approvalComponent } from "../src/capabilities/approval.ts"
import type { WebFetchPort } from "../src/capabilities/web.ts"
import { webSearchProvider, webSearchTools } from "../src/capabilities/web-search.ts"
import {
  fileWebSearchConfigStore,
  parseWebSearchConfig,
  validateWebSearchConfig,
  webSearchAdmin,
} from "../src/web-search-admin.ts"

function memoryCredentialFs(): {
  readonly fs: CredentialFileSystem
  readonly files: Map<string, string>
} {
  const files = new Map<string, string>()
  return {
    files,
    fs: {
      ensureDirectory: () => Promise.resolve(),
      readTextFile: (path) => Promise.resolve(files.get(path)),
      writePrivateFile: (path, content) => {
        files.set(path, content)
        return Promise.resolve()
      },
      remove: (path) => {
        files.delete(path)
        return Promise.resolve()
      },
    },
  }
}

function fakeFetch(
  handler: (
    url: string,
    init: { method: string; headers: Record<string, string>; body?: string },
  ) => {
    status: number
    body?: string
    headers?: [string, string][]
  },
): WebFetchPort {
  return {
    fetch(url, init) {
      const out = handler(url, init)
      const bytes = out.body === undefined ? null : new TextEncoder().encode(out.body)
      const body = bytes === null ? null : new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes)
          controller.close()
        },
      })
      return Promise.resolve({
        status: out.status,
        statusText: "",
        url,
        headers: out.headers ?? [["content-type", "application/json"]],
        body,
      })
    },
  }
}

function fakeModels(
  defaultRef: { provider: string; model: string } | undefined,
  supportsWebSearch: boolean,
) {
  return {
    default: defaultRef,
    resolve: () => ({
      info: { ref: defaultRef! },
      llm: {
        ...(supportsWebSearch ? { capabilities: { webSearch: true } } : {}),
        complete: () => Promise.resolve({ content: "ok" }),
      },
    }),
  }
}

Deno.test("webSearchAdmin: valida esquema de web-search.json y falla cerrado", () => {
  assertEquals(validateWebSearchConfig({ version: 1, mode: "auto", providerFallback: true }), {
    version: 1,
    mode: "auto",
    providerFallback: true,
  })
  assertEquals(
    parseWebSearchConfig('{"version":1,"mode":"provider","providerFallback":true}'),
    { version: 1, mode: "provider", providerFallback: true },
  )
  for (
    const bad of [
      null,
      [],
      { version: 2, mode: "auto", providerFallback: true },
      { version: 1, mode: "google", providerFallback: true },
      { version: 1, mode: "auto", providerFallback: "yes" },
      { version: 1, mode: "auto", providerFallback: true, secret: "nope" },
    ]
  ) {
    let failed = false
    try {
      validateWebSearchConfig(bad)
    } catch (error) {
      failed = error instanceof HarnessError && error.code === HarnessErrorCode.INVALID_INPUT
    }
    assert(failed, `expected invalid_input for ${JSON.stringify(bad)}`)
  }
})

Deno.test("webSearchAdmin: precedencia opción A (web-search.json → RORQUAL_WEB_SEARCH → auto)", async () => {
  const { fs, files } = memoryCredentialFs()
  const store = fileWebSearchConfigStore({ path: "/home/config/web-search.json", fileSystem: fs })
  const credentials = credentialService({
    store: fileCredentialStore({ path: "/home/config/credentials.json", fileSystem: fs }),
    fileSystem: fs,
    environment: { BRAVE_API_KEY: "brave-env", TAVILY_API_KEY: "tavily-env" },
  })
  const admin = webSearchAdmin({
    store,
    credentials,
    environment: {
      RORQUAL_WEB_SEARCH: "tavily",
      BRAVE_API_KEY: "brave-env",
      TAVILY_API_KEY: "tavily-env",
    },
    models: fakeModels({ provider: "openrouter", model: "openai/gpt-5.2" }, true),
  })

  // Sin web-search.json, manda RORQUAL_WEB_SEARCH=tavily.
  const initial = await admin.status()
  assertEquals(initial.config.source, "env")
  assertEquals(initial.config.mode, "tavily")
  assertEquals(initial.effective, {
    level: 1,
    mode: "backend",
    backend: "tavily",
    reason: "backend_configured",
  })

  // Guardar en web-search.json prevalece sobre RORQUAL_WEB_SEARCH (opción A).
  const forcedProvider = await admin.update({ mode: "provider" })
  assertEquals(forcedProvider.config.source, "file")
  assertEquals(forcedProvider.config.mode, "provider")
  assertEquals(forcedProvider.config.providerFallback, true)
  assertEquals(forcedProvider.effective, {
    level: 2,
    mode: "provider",
    provider: "openrouter",
    reason: "provider_fallback",
  })
  assert(files.has("/home/config/web-search.json"))

  // Desactivar completamente (nivel 3).
  const disabled = await admin.update({ mode: "none" })
  assertEquals(disabled.config.mode, "none")
  assertEquals(disabled.config.providerFallback, false)
  assertEquals(disabled.effective, { level: 0, mode: "none", reason: "disabled" })

  // Restablecer borra web-search.json y vuelve a RORQUAL_WEB_SEARCH=tavily.
  const reset = await admin.reset()
  assertEquals(reset.config.source, "env")
  assertEquals(reset.config.mode, "tavily")
  assert(!files.has("/home/config/web-search.json"))
})

Deno.test("webSearchAdmin: RORQUAL_WEB_SEARCH=none delega a nivel 2 y conserva D327", async () => {
  const admin = webSearchAdmin({
    environment: { RORQUAL_WEB_SEARCH: "none", BRAVE_API_KEY: "brave-env" },
    models: fakeModels({ provider: "openai", model: "gpt-5.2" }, true),
  })
  const view = await admin.status()
  assertEquals(view.config.source, "env")
  assertEquals(view.config.mode, "provider")
  assertEquals(view.effective, {
    level: 2,
    mode: "provider",
    provider: "openai",
    reason: "provider_fallback",
  })
  const resolved = await admin.resolveSession()
  assertEquals(resolved.backend, undefined)
  assertEquals(resolved.providerFallback, true)
})

Deno.test("webSearchAdmin: guarda/elimina credenciales sin exponer secretos y valida SearXNG", async () => {
  const { fs, files } = memoryCredentialFs()
  const store = fileWebSearchConfigStore({ path: "/cfg/web-search.json", fileSystem: fs })
  const credentials = credentialService({
    store: fileCredentialStore({ path: "/cfg/credentials.json", fileSystem: fs }),
    fileSystem: fs,
    environment: {},
  })
  const admin = webSearchAdmin({
    store,
    credentials,
    models: fakeModels({ provider: "deepseek", model: "deepseek-chat" }, false),
  })

  const empty = await admin.status()
  assertEquals(empty.effective, {
    level: 0,
    mode: "provider",
    reason: "unsupported_model",
  })

  // Guardar clave de Brave: jamás aparece en status().
  const withBrave = await admin.saveCredential("brave", "  super-secret-brave-key  ")
  assert(!JSON.stringify(withBrave).includes("super-secret-brave-key"))
  const braveRow = withBrave.backends.find((b) => b.id === "brave")!
  assertEquals(braveRow.configured, true)
  assertEquals(braveRow.source, "store")
  assertEquals(withBrave.effective, {
    level: 1,
    mode: "backend",
    backend: "brave",
    reason: "backend_configured",
  })

  // SearXNG rechaza credenciales embebidas, protocolos inválidos o caracteres de control.
  await assertRejects(
    () => admin.saveCredential("searxng", "http://user:pass@127.0.0.1:8888"),
    HarnessError,
  )
  await assertRejects(
    () => admin.saveCredential("searxng", "file:///etc/passwd"),
    HarnessError,
  )
  await assertRejects(
    () => admin.saveCredential("brave", "bad\nkey"),
    HarnessError,
  )

  // SearXNG válido normaliza sin slash final y expone endpoint saneado.
  const withSearx = await admin.saveCredential("searxng", "http://127.0.0.1:8888/search/?q=ignored")
  const searxRow = withSearx.backends.find((b) => b.id === "searxng")!
  assertEquals(searxRow.configured, true)
  assertEquals(searxRow.endpoint, "http://127.0.0.1:8888/search")
  assert(files.get("/cfg/credentials.json")?.includes('"web-search:searxng-url"'))

  // Quitar clave de Brave cae a SearXNG en modo auto.
  const removed = await admin.removeCredential("brave")
  assertEquals(removed.effective, {
    level: 1,
    mode: "backend",
    backend: "searxng",
    reason: "backend_configured",
  })
})

Deno.test("webSearchAdmin: testBackend verifica conectividad y rechaza redirects sin filtrar secretos", async () => {
  const { fs } = memoryCredentialFs()
  const credentials = credentialService({
    store: fileCredentialStore({ path: "/cfg/credentials.json", fileSystem: fs }),
    fileSystem: fs,
    environment: {},
  })
  await credentials.save("web-search:brave", "my-secret-token-xyz")
  await credentials.save("web-search:searxng-url", "http://127.0.0.1:8888")

  let now = 1000
  const okAdmin = webSearchAdmin({
    credentials,
    fetch: fakeFetch((url, init) => {
      now += 42
      if (url.startsWith("https://api.search.brave.com")) {
        assertEquals(init.headers["x-subscription-token"], "my-secret-token-xyz")
        return {
          status: 200,
          body: JSON.stringify({
            web: { results: [{ title: "Rorqual", url: "https://example.com", description: "ok" }] },
          }),
        }
      }
      return {
        status: 302,
        headers: [["location", "https://evil.test"]],
      }
    }),
    now: () => now,
  })

  const ok = await okAdmin.testBackend("brave")
  assertEquals(ok, { ok: true, backend: "brave", resultCount: 1, latencyMs: 42 })

  // Redirect rechazado cerrado.
  const redirErr = await assertRejects(() => okAdmin.testBackend("searxng"), HarnessError)
  assertEquals(redirErr.code, HarnessErrorCode.PERMISSION_DENIED)

  // Sin credencial -> missing_credential.
  const missingErr = await assertRejects(() => okAdmin.testBackend("tavily"), HarnessError)
  assertEquals(missingErr.code, HarnessErrorCode.MISSING_CREDENTIAL)
})

Deno.test("webSearchProvider: resolve() aplica cambios en la próxima sesión y respeta endurecimiento del perfil", async () => {
  const { fs } = memoryCredentialFs()
  const store = fileWebSearchConfigStore({ path: "/cfg/web-search.json", fileSystem: fs })
  const credentials = credentialService({
    store: fileCredentialStore({ path: "/cfg/credentials.json", fileSystem: fs }),
    fileSystem: fs,
    environment: {},
  })
  const admin = webSearchAdmin({ store, credentials })

  const mountSession = async (profileFallback?: boolean) => {
    const ctx = Context.create()
    await ctx.use(eventsComponent()).await()
    await ctx.use(toolsProvider([])).await()
    await ctx.use(approvalComponent({ policy: () => "allow" })).await()
    await ctx.use(
      webSearchProvider({
        resolve: () => admin.resolveSession(),
        ...(profileFallback === undefined ? {} : { providerFallback: profileFallback }),
      }),
      { sessionId: "s1" },
    ).await()
    await ctx.use(webSearchTools()).await()
    const mode = ctx.webSearch.mode
    const hasTool = ctx.tools.list().some((t) => t.name === "web_search")
    await ctx.fiber.dispose()
    return { mode, hasTool }
  }

  // Por defecto sin backend -> nivel 2 (provider), sin tool local.
  assertEquals(await mountSession(), { mode: "provider", hasTool: false })

  // Si el perfil fija providerFallback: false, el endurecimiento prevalece.
  assertEquals(await mountSession(false), { mode: "none", hasTool: false })

  // Guardar Brave -> la próxima sesión nace en nivel 1 con tool web_search.
  await admin.saveCredential("brave", "brave-key-1")
  assertEquals(await mountSession(), { mode: "backend", hasTool: true })

  // Cambiar a "none" -> la próxima sesión nace desactivada.
  await admin.update({ mode: "none" })
  assertEquals(await mountSession(), { mode: "none", hasTool: false })
})

Deno.test("home: homeLayout incluye webSearch y migrateHome copia web-search.json a config", async () => {
  const layout = homeLayout("/tmp/rorqual")
  assertEquals(layout.webSearch, "/tmp/rorqual/web-search.json")

  const copied: Array<[string, string]> = []
  const report = await migrateHome({
    source: "/home/u/.rorqual",
    target: {
      config: "/home/u/.config/rorqual",
      data: "/home/u/.local/share/rorqual",
      cache: "/home/u/.cache/rorqual",
      state: "/home/u/.local/state/rorqual",
      source: "xdg",
    },
    fileSystem: {
      exists: (path) => Promise.resolve(path === "/home/u/.rorqual"),
      listEntries: () => Promise.resolve([{ name: "web-search.json", kind: "file" }]),
      ensureDirectory: () => Promise.resolve(),
      copyEntry: (from, to) => {
        copied.push([from, to])
        return Promise.resolve()
      },
    },
  })
  assertEquals(report.items.length, 1)
  assertEquals(copied, [[
    "/home/u/.rorqual/web-search.json",
    "/home/u/.config/rorqual/web-search.json",
  ]])
})
