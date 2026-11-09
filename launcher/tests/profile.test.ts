/** La declaración de perfil: esquema, digest, semilla y lectura (M13.2). */
import { assertEquals, assertRejects } from "@std/assert"
import { LauncherError } from "../src/errors.ts"
import { loadProfile, seedFromProfile, validateProfile } from "../src/profile.ts"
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
  const validated = await validateProfile(profile({ v: 1, composition: "default" }), "dev")
  assertEquals(validated.name, "dev")
  assertEquals(validated.profile, { v: 1, composition: "default" })
  assertEquals(/^[0-9a-f]{64}$/.test(validated.digest), true)
})

Deno.test("profile: el digest es estable ante el orden y cambia con el contenido", async () => {
  const first = await validateProfile(
    profile({ v: 1, composition: "default", mode: "repl" }),
    "dev",
  )
  const reordered = await validateProfile(
    profile({ mode: "repl", composition: "default", v: 1 }),
    "dev",
  )
  const changed = await validateProfile(
    profile({ v: 1, composition: "default", mode: "serve" }),
    "dev",
  )
  assertEquals(first.digest, reordered.digest)
  assertEquals(first.digest === changed.digest, false)
})

Deno.test("profile: JSON inválido, forma o versión se rechazan nombrando el campo", async () => {
  assertEquals((await rejects(validateProfile("{", "dev"))).code, "invalid_profile")
  assertEquals((await rejects(validateProfile("[]", "dev"))).code, "invalid_profile")
  assertEquals((await rejects(validateProfile("null", "dev"))).code, "invalid_profile")
  const version = await rejects(validateProfile(profile({ v: 2, composition: "default" }), "dev"))
  assertEquals(version.code, "invalid_profile")
  assertEquals(version.message.includes('"v"'), true)
})

Deno.test("profile: una clave desconocida es error y la nombra", async () => {
  const error = await rejects(
    validateProfile(profile({ v: 1, composition: "default", sessions: "/tmp" }), "dev"),
  )
  assertEquals(error.code, "invalid_profile")
  assertEquals(error.message.includes("sessions"), true)
})

Deno.test("profile: composición, modo y plataforma son claves, no rutas", async () => {
  for (const composition of ["", "Default", "a/b", "../x"]) {
    const error = await rejects(validateProfile(profile({ v: 1, composition }), "dev"))
    assertEquals(error.code, "invalid_profile")
    assertEquals(error.message.includes("composition"), true)
  }
  assertEquals(
    (await rejects(validateProfile(profile({ v: 1, composition: "default", mode: "A" }), "dev")))
      .message.includes("mode"),
    true,
  )
  assertEquals(
    (await rejects(
      validateProfile(profile({ v: 1, composition: "default", platform: "no va" }), "dev"),
    )).message.includes("platform"),
    true,
  )
})

Deno.test("profile: executionMode admite los tres modos y rechaza el resto", async () => {
  for (const executionMode of ["read-only", "workspace-write", "full"]) {
    const validated = await validateProfile(
      profile({ v: 1, composition: "default", executionMode }),
      "dev",
    )
    assertEquals(validated.profile.executionMode, executionMode)
  }
  const error = await rejects(
    validateProfile(profile({ v: 1, composition: "default", executionMode: "sandbox" }), "dev"),
  )
  assertEquals(error.code, "invalid_profile")
})

Deno.test("profile: capabilities es un objeto de objetos con nombres válidos", async () => {
  const validated = await validateProfile(
    profile({
      v: 1,
      composition: "default",
      capabilities: { compaction: { reserveTokens: 1024 }, meter: {} },
    }),
    "dev",
  )
  assertEquals(validated.profile.capabilities, { compaction: { reserveTokens: 1024 }, meter: {} })
  assertEquals(
    (await rejects(
      validateProfile(profile({ v: 1, composition: "default", capabilities: [] }), "dev"),
    )).code,
    "invalid_profile",
  )
  assertEquals(
    (await rejects(
      validateProfile(
        profile({ v: 1, composition: "default", capabilities: { compaction: 4 } }),
        "dev",
      ),
    )).code,
    "invalid_profile",
  )
  assertEquals(
    (await rejects(
      validateProfile(
        profile({ v: 1, composition: "default", capabilities: { Compaction: {} } }),
        "dev",
      ),
    )).code,
    "invalid_profile",
  )
})

Deno.test("profile: approval exige scope profile y valores que no autoricen de más", async () => {
  const validated = await validateProfile(
    profile({
      v: 1,
      composition: "default",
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
      profile({ v: 1, composition: "default", approval: { scope: "session" } }),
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
      validateProfile(profile({ v: 1, composition: "default", approval }), "dev"),
    )
    assertEquals(error.code, "invalid_profile")
  }
})

Deno.test("profile: un nombre de archivo inválido se rechaza antes de leer", async () => {
  assertEquals(
    (await rejects(validateProfile(profile({ v: 1, composition: "default" }), "Dev")))
      .code,
    "invalid_profile",
  )
})

Deno.test("profile: la semilla solo lleva lo que la declaración fija", async () => {
  const minimal = seedFromProfile(
    await validateProfile(profile({ v: 1, composition: "default" }), "dev"),
  )
  assertEquals(minimal.composition, "default")
  assertEquals(minimal.mode, undefined)
  assertEquals(minimal.root, undefined)
  assertEquals(minimal.capabilities, undefined)
  assertEquals(minimal.source?.kind, "profile")

  const full = seedFromProfile(
    await validateProfile(
      profile({
        v: 1,
        composition: "capabilities",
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
    loadProfile("dev", fakeProfiles({ prod: profile({ v: 1, composition: "default" }) }), "deno"),
  )
  assertEquals(missing.code, "invalid_profile")
  assertEquals(missing.message.includes("available: prod"), true)

  const mismatch = await rejects(
    loadProfile(
      "dev",
      fakeProfiles({ dev: profile({ v: 1, composition: "default", platform: "node" }) }),
      "deno",
    ),
  )
  assertEquals(mismatch.code, "platform_mismatch")
  assertEquals(mismatch.message.includes("node"), true)
  assertEquals(mismatch.message.includes("deno"), true)
})

Deno.test("profile: loadProfile acepta inherit y la plataforma propia", async () => {
  const files = {
    inherit: profile({ v: 1, composition: "default", platform: "inherit" }),
    deno: profile({ v: 1, composition: "default", platform: "deno" }),
  }
  const reader = fakeProfiles(files)
  assertEquals((await loadProfile("inherit", reader, "deno")).name, "inherit")
  assertEquals((await loadProfile("deno", reader, "deno")).name, "deno")
})
