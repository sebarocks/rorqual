/** La declaración de perfil: esquema, digest, semilla y lectura (M13.2). */
import { assertEquals, assertRejects } from "@std/assert"
import { LauncherError } from "../src/errors.ts"
import {
  builtinComposition,
  loadProfile,
  seedFromProfile,
  validateProfile,
} from "../src/profile.ts"
import { fakeProfiles } from "./support/fakes.ts"

function profile(value: unknown): string {
  return JSON.stringify(value)
}

function failure(error: unknown): LauncherError {
  if (error instanceof LauncherError) return error
  throw error
}

async function rejects(promise: Promise<unknown>): Promise<LauncherError> {
  return failure(await assertRejects(() => promise))
}

Deno.test("profile: una declaración mínima se valida y produce un digest", async () => {
  const validated = await validateProfile(profile({ v: 2, plugins: [{ id: "default" }] }), "dev")
  assertEquals(validated.name, "dev")
  assertEquals(validated.profile, { v: 2, plugins: [{ id: "default" }] })
  assertEquals(/^[0-9a-f]{64}$/.test(validated.digest), true)
})

Deno.test("profile: el digest es estable ante el orden y cambia con el contenido", async () => {
  const first = await validateProfile(
    profile({ v: 2, plugins: [{ id: "default" }], mode: "repl" }),
    "dev",
  )
  const reordered = await validateProfile(
    profile({ mode: "repl", plugins: [{ id: "default" }], v: 2 }),
    "dev",
  )
  const changed = await validateProfile(
    profile({ v: 2, plugins: [{ id: "default" }], mode: "serve" }),
    "dev",
  )
  assertEquals(first.digest, reordered.digest)
  assertEquals(first.digest === changed.digest, false)
})

Deno.test("profile: JSON inválido, forma o versión se rechazan nombrando el campo", async () => {
  assertEquals((await rejects(validateProfile("{", "dev"))).code, "invalid_profile")
  assertEquals((await rejects(validateProfile("[]", "dev"))).code, "invalid_profile")
  assertEquals((await rejects(validateProfile("null", "dev"))).code, "invalid_profile")
  const version = await rejects(
    validateProfile(profile({ v: 3, plugins: [{ id: "default" }] }), "dev"),
  )
  assertEquals(version.code, "invalid_profile")
  assertEquals(version.message.includes('"v"'), true)
})

Deno.test("profile: una clave desconocida es error y la nombra", async () => {
  const error = await rejects(
    validateProfile(profile({ v: 2, plugins: [{ id: "default" }], sessions: "/tmp" }), "dev"),
  )
  assertEquals(error.code, "invalid_profile")
  assertEquals(error.message.includes("sessions"), true)
})

Deno.test("profile: el id del plugin, el modo y la plataforma son claves, no rutas", async () => {
  for (const composition of ["", "Default", "a/b", "../x"]) {
    const error = await rejects(
      validateProfile(profile({ v: 2, plugins: [{ id: composition }] }), "dev"),
    )
    assertEquals(error.code, "invalid_profile")
    assertEquals(error.message.includes("id"), true)
  }
  assertEquals(
    (await rejects(
      validateProfile(profile({ v: 2, plugins: [{ id: "default" }], mode: "A" }), "dev"),
    ))
      .message.includes("mode"),
    true,
  )
  assertEquals(
    (await rejects(
      validateProfile(profile({ v: 2, plugins: [{ id: "default" }], platform: "no va" }), "dev"),
    )).message.includes("platform"),
    true,
  )
})

Deno.test("profile: executionMode admite los tres modos y rechaza el resto", async () => {
  for (const executionMode of ["read-only", "workspace-write", "full"]) {
    const validated = await validateProfile(
      profile({ v: 2, plugins: [{ id: "default" }], executionMode }),
      "dev",
    )
    assertEquals(validated.profile.executionMode, executionMode)
  }
  const error = await rejects(
    validateProfile(
      profile({ v: 2, plugins: [{ id: "default" }], executionMode: "sandbox" }),
      "dev",
    ),
  )
  assertEquals(error.code, "invalid_profile")
})

Deno.test("profile: capabilities es un objeto de objetos con nombres válidos", async () => {
  const validated = await validateProfile(
    profile({
      v: 2,
      plugins: [{ id: "default" }],
      capabilities: { compaction: { reserveTokens: 1024 }, meter: {} },
    }),
    "dev",
  )
  assertEquals(validated.profile.capabilities, { compaction: { reserveTokens: 1024 }, meter: {} })
  assertEquals(
    (await rejects(
      validateProfile(profile({ v: 2, plugins: [{ id: "default" }], capabilities: [] }), "dev"),
    )).code,
    "invalid_profile",
  )
  assertEquals(
    (await rejects(
      validateProfile(
        profile({ v: 2, plugins: [{ id: "default" }], capabilities: { compaction: 4 } }),
        "dev",
      ),
    )).code,
    "invalid_profile",
  )
  assertEquals(
    (await rejects(
      validateProfile(
        profile({ v: 2, plugins: [{ id: "default" }], capabilities: { Compaction: {} } }),
        "dev",
      ),
    )).code,
    "invalid_profile",
  )
})

Deno.test("profile: approval exige scope profile y valores que no autoricen de más", async () => {
  const validated = await validateProfile(
    profile({
      v: 2,
      plugins: [{ id: "default" }],
      approval: {
        scope: "profile",
        policy: { shell: "ask" },
        timeoutMs: 1000,
        defaultOutcome: "denied",
      },
    }),
    "dev",
  )
  assertEquals(validated.profile.approval?.scope, "profile")

  const badScope = await rejects(
    validateProfile(
      profile({ v: 2, plugins: [{ id: "default" }], approval: { scope: "session" } }),
      "dev",
    ),
  )
  assertEquals(badScope.message.includes("scope"), true)

  for (
    const approval of [
      { scope: "profile", policy: { shell: "maybe" } },
      { scope: "profile", timeoutMs: 0 },
      { scope: "profile", defaultOutcome: "allow" },
      { scope: "profile", extra: true },
    ]
  ) {
    const error = await rejects(
      validateProfile(profile({ v: 2, plugins: [{ id: "default" }], approval }), "dev"),
    )
    assertEquals(error.code, "invalid_profile")
  }
})

Deno.test("profile: un nombre de archivo inválido se rechaza antes de leer", async () => {
  assertEquals(
    (await rejects(validateProfile(profile({ v: 2, plugins: [{ id: "default" }] }), "Dev")))
      .code,
    "invalid_profile",
  )
})

Deno.test("profile: la semilla solo lleva lo que la declaración fija", async () => {
  const minimal = seedFromProfile(
    await validateProfile(profile({ v: 2, plugins: [{ id: "default" }] }), "dev"),
  )
  assertEquals(minimal.composition, "default")
  assertEquals(minimal.mode, undefined)
  assertEquals(minimal.root, undefined)
  assertEquals(minimal.capabilities, undefined)
  assertEquals(minimal.source?.kind, "profile")

  const full = seedFromProfile(
    await validateProfile(
      profile({
        v: 2,
        plugins: [{ id: "capabilities" }],
        mode: "serve",
        executionMode: "read-only",
        capabilities: { fs: { maxBytes: 1024 } },
      }),
      "dev",
    ),
  )
  assertEquals(full.mode, "serve")
  assertEquals(full.root, { executionMode: "read-only" })
  assertEquals(full.composition, "capabilities")
  assertEquals(full.capabilities, { fs: { maxBytes: 1024 } })
  assertEquals(full.source?.kind, "profile")
})

Deno.test("profile: loadProfile sin lector, sin perfil o con otra plataforma falla cerrado", async () => {
  const noReader = await rejects(loadProfile("dev", undefined, "deno"))
  assertEquals(noReader.code, "unavailable")

  const missing = await rejects(
    loadProfile(
      "dev",
      fakeProfiles({ prod: profile({ v: 2, plugins: [{ id: "default" }] }) }),
      "deno",
    ),
  )
  assertEquals(missing.code, "invalid_profile")
  assertEquals(missing.message.includes("available: prod"), true)

  const mismatch = await rejects(
    loadProfile(
      "dev",
      fakeProfiles({ dev: profile({ v: 2, plugins: [{ id: "default" }], platform: "node" }) }),
      "deno",
    ),
  )
  assertEquals(mismatch.code, "platform_mismatch")
  assertEquals(mismatch.message.includes("node"), true)
  assertEquals(mismatch.message.includes("deno"), true)
})

Deno.test("profile: loadProfile acepta inherit y la plataforma propia", async () => {
  const files = {
    inherit: profile({ v: 2, plugins: [{ id: "default" }], platform: "inherit" }),
    deno: profile({ v: 2, plugins: [{ id: "default" }], platform: "deno" }),
  }
  const reader = fakeProfiles(files)
  assertEquals((await loadProfile("inherit", reader, "deno")).name, "inherit")
  assertEquals((await loadProfile("deno", reader, "deno")).name, "deno")
})

Deno.test("profile: v1 se rechaza y el mensaje dice cómo se reescribe", async () => {
  const error = await rejects(
    validateProfile(profile({ v: 1, composition: "capabilities" }), "dev"),
  )
  assertEquals(error.code, "invalid_profile")
  assertEquals(error.message.includes('"v": 2'), true)
  assertEquals(error.message.includes('"plugins"'), true)
  assertEquals(error.message.includes('"capabilities"'), true)
})

Deno.test("profile: plugins exige lista y un único incorporado", async () => {
  const missing = await rejects(validateProfile(profile({ v: 2 }), "dev"))
  assertEquals(missing.message.includes("plugins"), true)
  const empty = await rejects(validateProfile(profile({ v: 2, plugins: [] }), "dev"))
  assertEquals(empty.message.includes("at least one"), true)
  const twice = await rejects(
    validateProfile(profile({ v: 2, plugins: [{ id: "default" }, { id: "default" }] }), "dev"),
  )
  assertEquals(twice.message.includes("twice"), true)
  const none = await rejects(
    validateProfile(profile({ v: 2, plugins: [{ id: "a", hash: "0123456789abcdef" }] }), "dev"),
  )
  assertEquals(none.message.includes("no builtin composition"), true)
  const two = await rejects(
    validateProfile(profile({ v: 2, plugins: [{ id: "a" }, { id: "b" }] }), "dev"),
  )
  assertEquals(two.message.includes("more than one"), true)
})

Deno.test("profile: el incorporado no se deshabilita y el hash es de 16 hex", async () => {
  const disabled = await rejects(
    validateProfile(profile({ v: 2, plugins: [{ id: "default", disabled: true }] }), "dev"),
  )
  assertEquals(disabled.message.includes("cannot be disabled"), true)
  for (const hash of ["", "ABCDEF0123456789", "0123", "0123456789abcdef0"]) {
    const error = await rejects(
      validateProfile(profile({ v: 2, plugins: [{ id: "default" }, { id: "ext", hash }] }), "dev"),
    )
    assertEquals(error.message.includes("hash"), true)
  }
})

Deno.test("profile: una entrada de plugins no admite claves de más", async () => {
  const error = await rejects(
    validateProfile(profile({ v: 2, plugins: [{ id: "default", scope: "profile" }] }), "dev"),
  )
  assertEquals(error.code, "invalid_profile")
  assertEquals(error.message.includes("scope"), true)
})

Deno.test("profile: los artefactos declarados no cambian el incorporado", async () => {
  const validated = await validateProfile(
    profile({
      v: 2,
      plugins: [{ id: "capabilities" }, { id: "notes", hash: "0123456789abcdef" }],
    }),
    "dev",
  )
  assertEquals(validated.profile.plugins.length, 2)
  assertEquals(validated.profile.plugins[1], { id: "notes", hash: "0123456789abcdef" })
  assertEquals(builtinComposition(validated.profile.plugins, "dev"), "capabilities")
  assertEquals(seedFromProfile(validated).composition, "capabilities")
})

Deno.test("profile: llm declara provider, model y dialecto y viaja en la semilla (D276)", async () => {
  const validated = await validateProfile(
    profile({
      v: 2,
      plugins: [{ id: "default" }],
      llm: { provider: "openai", model: "gpt-5.2", dialect: "openai-chat" },
    }),
    "dev",
  )
  assertEquals(validated.profile.llm, {
    provider: "openai",
    model: "gpt-5.2",
    dialect: "openai-chat",
  })
  assertEquals(seedFromProfile(validated).root?.llm, validated.profile.llm)

  const simple = await validateProfile(
    profile({ v: 2, plugins: [{ id: "default" }], llm: { provider: "openai", model: "gpt-5.2" } }),
    "dev",
  )
  assertEquals(seedFromProfile(simple).root?.llm, { provider: "openai", model: "gpt-5.2" })
})

Deno.test("profile: un llm incompleto o con claves de más se rechaza", async () => {
  for (
    const llm of [
      { model: "gpt-5.2" },
      { provider: "openai" },
      { provider: "", model: "gpt-5.2" },
      { provider: "OpenAI", model: "gpt-5.2" },
      { provider: "openai", model: "" },
      { provider: "openai", model: "gpt-5.2", temperature: 1 },
    ]
  ) {
    const error = await rejects(
      validateProfile(profile({ v: 2, plugins: [{ id: "default" }], llm }), "dev"),
    )
    assertEquals(error.code, "invalid_profile")
    assertEquals(error.message.includes("llm"), true)
  }
})

Deno.test("profile: el llm cambia el digest", async () => {
  const a = await validateProfile(
    profile({ v: 2, plugins: [{ id: "default" }], llm: { provider: "openai", model: "a" } }),
    "dev",
  )
  const b = await validateProfile(
    profile({ v: 2, plugins: [{ id: "default" }], llm: { provider: "openai", model: "b" } }),
    "dev",
  )
  assertEquals(a.digest === b.digest, false)
})
