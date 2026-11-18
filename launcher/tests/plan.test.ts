/**
 * Pruebas del plan del perfil en el lanzador (A2.2).
 *
 * El plan es lo que `--show` imprime, lo que la sesión monta y lo que se re-verifica contra el
 * cierre aprobado. Aquí se fija la resolución con las claves de cada ámbito, el estado de
 * aprobación y el arranque lenitivo del modo `profile` cuando el plan todavía no cierra.
 */
import { assertEquals, assertRejects } from "@std/assert"
import {
  defaultComposition,
  type ExtensionStore,
  type ExtensionStoreFactory,
  serializeClosure,
} from "@rorqual/harness"
import { resolveComposition, resolveLaunchPlan } from "../src/compose.ts"
import { resolveLayout } from "../src/layout.ts"
import { defaultModes } from "../src/modes/modes.ts"
import { validateProfile } from "../src/profile.ts"
import type { LaunchPlan, Selection } from "../src/contracts.ts"
import { LauncherError } from "../src/errors.ts"
import { basePorts, rootOptions } from "./support/fakes.ts"

const HASH = "0123456789abcdef"
const DECLARATION = `${
  JSON.stringify(
    {
      v: 2,
      plugins: [{ id: "capabilities" }, { id: "notes", hash: HASH }],
    },
    null,
    2,
  )
}\n`
const INDEX = `${
  JSON.stringify({
    type: "install",
    id: "notes",
    purpose: "Notes",
    hash: HASH,
    format: "source",
    link: "inline",
    scope: "profile",
    mount: "session",
    intent: { inject: ["tools"], provide: [] },
    createdAt: "2026-01-01T00:00:00.000Z",
  })
}\n`

function factory(declaration = DECLARATION, index = INDEX): ExtensionStoreFactory {
  let closure: string | undefined
  const store: ExtensionStore = {
    readIndex: () => Promise.resolve(index.length === 0 ? undefined : index),
    appendIndex: () => Promise.resolve(),
    readClosure: () => Promise.resolve(closure),
    writeClosure: (text) => {
      closure = text
      return Promise.resolve()
    },
    readDeclaration: () => Promise.resolve(declaration),
    writeDeclaration: () => Promise.resolve(),
    removeAll: () => Promise.resolve(),
  }
  return {
    forProfile: () => store,
    objects: {
      putTree: () => Promise.reject(new Error("unused")),
      readTree: () => Promise.resolve(undefined),
      entryUrl: () => "mem://unused/mod.js",
      list: () => Promise.resolve([]),
      removeTree: () => Promise.resolve(),
    },
    profiles: () => Promise.resolve(["dev"]),
    recordProfileApproval: () => Promise.resolve(),
    writeProfileDescriptor: () => Promise.resolve(),
  }
}

function selection(mode: string): Selection {
  return {
    v: 2,
    mode,
    root: {},
    options: {},
    source: { kind: "profile", name: "dev", digest: "digest" },
    composition: "default",
  }
}

async function planFor(
  store: ExtensionStoreFactory,
  mode: string,
  declaration = DECLARATION,
): Promise<LaunchPlan | undefined> {
  const sel = selection(mode)
  const ports = basePorts({ extensionStore: store })
  const layout = resolveLayout(sel, ports)
  const root = rootOptions({ sessionComposition: defaultComposition() })
  const resolved = await resolveComposition(root, sel, ports, layout)
  const composition = defaultModes().get(mode)!
  const profile = await validateProfile(declaration, "dev")
  return await resolveLaunchPlan({
    profile,
    selection: sel,
    ports,
    root,
    layout,
    resolved,
    composition,
  })
}

Deno.test("plan del lanzador: resuelve, separa ámbitos y marca la aprobación pendiente", async () => {
  const store = factory()
  const plan = await planFor(store, "serve")
  assertEquals(plan?.closure?.nodes.map((node) => node.id), ["notes"])
  assertEquals(plan?.closure?.scopeKeys.session?.includes("tools"), true)
  assertEquals(plan?.closure?.scopeKeys.profile?.includes("http"), true)
  assertEquals(plan?.approval?.includes("no approved closure"), true)
  // Sellar el cierre del mismo plan lo deja aprobado.
  await store.forProfile("dev").writeClosure(serializeClosure(plan!.closure!))
  const approved = await planFor(store, "serve")
  assertEquals(approved?.approval, undefined)
})

Deno.test("plan del lanzador: un declarado no instalado es invalid_plan", async () => {
  const missing = `${
    JSON.stringify(
      {
        v: 2,
        plugins: [{ id: "capabilities" }, { id: "absent", hash: HASH }],
      },
      null,
      2,
    )
  }\n`
  const error = await assertRejects(
    () => planFor(factory(missing), "serve", missing),
    LauncherError,
  )
  assertEquals((error as LauncherError).code, "invalid_plan")
  assertEquals((error as LauncherError).message.includes("declared but not installed"), true)
})

Deno.test("plan del lanzador: el modo profile arranca aunque el plan no cierre", async () => {
  const missing = `${
    JSON.stringify(
      {
        v: 2,
        plugins: [{ id: "capabilities" }, { id: "absent", hash: HASH }],
      },
      null,
      2,
    )
  }\n`
  const plan = await planFor(factory(missing), "profile", missing)
  assertEquals(plan?.closure, undefined)
  assertEquals(plan?.approval?.includes("declared but not installed"), true)
  assertEquals(plan?.available.session !== undefined, true)
})
