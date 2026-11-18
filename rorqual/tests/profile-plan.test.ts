/**
 * Pruebas del plan del perfil y de su cierre (A2.2).
 *
 * Fijan el cruce declarado + instalado: un declarado no instalado es error, un instalado no
 * declarado no entra en el plan, `disabled` queda inactivo y la huella es lo que se aprueba y se
 * re-verifica al montar.
 */
import { assertEquals, assertRejects } from "@std/assert"
import {
  addProfilePlugin,
  type ExtensionStore,
  HarnessError,
  readApprovedClosure,
  readExtensionIndex,
  readProfilePlugins,
  removeProfilePlugin,
  resolveProfilePlan,
  resolveStoredProfilePlan,
  sealProfilePlan,
  serializeClosure,
  verifyApprovedClosure,
} from "../mod.ts"

const HASH_A = "0123456789abcdef"
const HASH_B = "fedcba9876543210"

function declaration(plugins: readonly Record<string, unknown>[]): string {
  return `${JSON.stringify({ v: 2, plugins }, null, 2)}\n`
}

function line(entry: {
  readonly id: string
  readonly hash: string
  readonly mount?: "session" | "profile" | "mode"
  readonly inject?: readonly string[]
  readonly provide?: readonly string[]
}): string {
  return JSON.stringify({
    type: "install",
    id: entry.id,
    purpose: `Purpose of ${entry.id}`,
    hash: entry.hash,
    format: "source",
    link: "inline",
    scope: "profile",
    mount: entry.mount ?? "session",
    intent: { inject: entry.inject ?? [], provide: entry.provide ?? [] },
    createdAt: "2026-01-01T00:00:00.000Z",
  })
}

class MemoryStore implements ExtensionStore {
  index = ""
  closure: string | undefined
  declarationText: string | undefined

  constructor(declarationText?: string) {
    this.declarationText = declarationText
  }

  readIndex(): Promise<string | undefined> {
    return Promise.resolve(this.index.length === 0 ? undefined : this.index)
  }

  appendIndex(line: string): Promise<void> {
    this.index = `${this.index}${line}\n`
    return Promise.resolve()
  }

  readClosure(): Promise<string | undefined> {
    return Promise.resolve(this.closure)
  }

  writeClosure(text: string): Promise<void> {
    this.closure = text
    return Promise.resolve()
  }

  readDeclaration(): Promise<string | undefined> {
    return Promise.resolve(this.declarationText)
  }

  writeDeclaration(text: string): Promise<void> {
    this.declarationText = text
    return Promise.resolve()
  }

  removeAll(): Promise<void> {
    this.index = ""
    this.closure = undefined
    return Promise.resolve()
  }
}

function errorOf(fn: () => unknown): HarnessError {
  try {
    fn()
  } catch (error) {
    if (error instanceof HarnessError) return error
    throw error
  }
  throw new Error("expected a HarnessError")
}

Deno.test("plugins: la lista exige exactamente un incorporado y hashes de 16 hex", () => {
  assertEquals(readProfilePlugins([{ id: "capabilities" }]), [{ id: "capabilities" }])
  assertEquals(
    readProfilePlugins([{ id: "capabilities" }, { id: "notes", hash: HASH_A }]),
    [{ id: "capabilities" }, { id: "notes", hash: HASH_A }],
  )
  assertEquals(
    errorOf(() => readProfilePlugins([{ id: "notes", hash: HASH_A }])).message.includes("builtin"),
    true,
  )
  assertEquals(
    errorOf(() => readProfilePlugins([{ id: "a" }, { id: "b" }])).message.includes(
      "more than one builtin",
    ),
    true,
  )
  assertEquals(
    errorOf(() => readProfilePlugins([{ id: "a", disabled: true }])).message.includes(
      "cannot be disabled",
    ),
    true,
  )
  assertEquals(
    errorOf(() =>
      readProfilePlugins([{ id: "a" }, { id: "b", hash: HASH_A }, { id: "b", hash: HASH_B }])
    ).message.includes("twice"),
    true,
  )
  assertEquals(
    errorOf(() => readProfilePlugins([{ id: "a" }, { id: "b", hash: "not-a-hash" }])).message
      .includes("16 lowercase hex"),
    true,
  )
  assertEquals(
    errorOf(() => readProfilePlugins([{ id: "a" }, { id: "b", hash: HASH_A, extra: 1 }])).message
      .includes("does not accept"),
    true,
  )
})

Deno.test("plugins: instalar añade o reemplaza la entrada y retirar la quita", () => {
  const base = declaration([{ id: "capabilities" }, { id: "notes", hash: HASH_A }])
  const added = addProfilePlugin(base, { id: "logo", hash: HASH_B })
  assertEquals(readProfilePlugins(JSON.parse(added).plugins), [
    { id: "capabilities" },
    { id: "notes", hash: HASH_A },
    { id: "logo", hash: HASH_B },
  ])
  const replaced = addProfilePlugin(added, { id: "notes", hash: HASH_B })
  assertEquals(readProfilePlugins(JSON.parse(replaced).plugins).find((p) => p.id === "notes"), {
    id: "notes",
    hash: HASH_B,
  })
  const removed = removeProfilePlugin(replaced, "notes")
  assertEquals(readProfilePlugins(JSON.parse(removed).plugins).map((p) => p.id), [
    "capabilities",
    "logo",
  ])
  // El incorporado no se reemplaza ni se retira: el perfil quedaría sin composición.
  assertEquals(
    errorOf(() => addProfilePlugin(base, { id: "capabilities", hash: HASH_B })).message.includes(
      "cannot be replaced",
    ),
    true,
  )
  assertEquals(
    errorOf(() => removeProfilePlugin(base, "capabilities")).message.includes("cannot be removed"),
    true,
  )
  // Quitar un id ausente es idempotente.
  assertEquals(
    readProfilePlugins(JSON.parse(removeProfilePlugin(base, "absent")).plugins).length,
    2,
  )
})

Deno.test("plan: declarado + instalado, orden por ámbito y no declarado fuera", async () => {
  const index = [
    line({ id: "provider", hash: HASH_A, provide: ["kv"] }),
    line({ id: "dependent", hash: HASH_B, inject: ["tools", "kv"] }),
    line({ id: "unused", hash: HASH_B }),
  ]
  const plan = await resolveProfilePlan({
    plugins: readProfilePlugins([
      { id: "capabilities" },
      { id: "dependent", hash: HASH_B },
      { id: "provider", hash: HASH_A },
    ]),
    index: readExtensionIndex(index.join("\n")).entries,
    available: { session: ["tools"], profile: [], mode: [] },
  })
  assertEquals(plan.nodes.map((node) => node.id), ["provider", "dependent"])
  assertEquals(plan.nodes.every((node) => node.mount === "session"), true)
  assertEquals(plan.nodes[0]?.purpose, "Purpose of provider")
  assertEquals(plan.scopeKeys.session, ["kv", "tools"])
})

Deno.test("plan: disabled queda inactivo y el declarado no instalado es error", async () => {
  const index = readExtensionIndex(
    [line({ id: "notes", hash: HASH_A })].join("\n"),
  ).entries
  const plan = await resolveProfilePlan({
    plugins: readProfilePlugins([
      { id: "capabilities" },
      { id: "notes", hash: HASH_A, disabled: true },
    ]),
    index,
    available: { session: ["tools"] },
  })
  assertEquals(plan.nodes, [])
  assertEquals(plan.inactive.map((node) => node.id), ["notes"])
  await assertRejects(
    () =>
      resolveProfilePlan({
        plugins: readProfilePlugins([
          { id: "capabilities" },
          { id: "missing", hash: HASH_A },
        ]),
        index,
        available: { session: ["tools"] },
      }),
    Error,
    "declared but not installed",
  )
})

Deno.test("plan: el cierre se serializa, se verifica y se re-verifica al cambiar", async () => {
  const store = new MemoryStore(declaration([
    { id: "capabilities" },
    { id: "notes", hash: HASH_A },
  ]))
  store.index = `${line({ id: "notes", hash: HASH_A })}\n`
  const available = { session: ["tools"], profile: [], mode: [] }
  const plan = await resolveStoredProfilePlan(store, available)
  const text = serializeClosure(plan)
  assertEquals(readApprovedClosure(text)?.fingerprint, plan.fingerprint)
  assertEquals(verifyApprovedClosure(plan, text), undefined)
  assertEquals(verifyApprovedClosure(plan, undefined)?.includes("no approved closure"), true)
  assertEquals(verifyApprovedClosure(plan, "not json")?.includes("not a v1 closure"), true)
  assertEquals(
    verifyApprovedClosure(plan, text.replace(plan.fingerprint, "0".repeat(64)))?.includes(
      "does not match",
    ),
    true,
  )

  const sealed = await sealProfilePlan(store, available)
  assertEquals(store.closure, serializeClosure(sealed))
  assertEquals(verifyApprovedClosure(plan, store.closure), undefined)
})

Deno.test("plan: sellar sin declaración falla cerrado", async () => {
  const store = new MemoryStore()
  await assertRejects(
    () => sealProfilePlan(store, { session: [] }),
    HarnessError,
    "has no declaration",
  )
})
