/**
 * Pruebas de `resolveInstallPlan` (C1, C3).
 *
 * Fijan la distinción que sostiene la decisión del plan: un plan **antes** roto que el nodo nuevo
 * repara se permite (`beforeError`), y un plan **después** irresoluble se rechaza (`error`). También
 * fijan el lector de claves de un cierre aprobado, que es lo que permite verificar un despliegue a
 * otro perfil sin conocer las claves de su proceso.
 */
import { assert, assertEquals } from "@std/assert"
import {
  type ArtifactObject,
  type ArtifactStore,
  type ArtifactTree,
  type DeploymentApproval,
  type ExtensionManifest,
  type ExtensionStore,
  type ExtensionStoreFactory,
  type ProfileArtifactDescriptor,
  readApprovedClosureScopeKeys,
  readExtensionManifest,
  resolveInstallPlan,
} from "../mod.ts"

const SOURCE =
  "export const component = { inject: [], provide: [], apply: async function* () {} }\n"

/** Claves del lanzador: el proceso publica `tools` y nada más. */
const AVAILABLE = Object.freeze({ session: ["tools"], profile: [], mode: [] })

class PlanStore implements ExtensionStoreFactory {
  readonly #declaration: string | undefined
  readonly #index: string | undefined
  readonly objects: ArtifactStore

  constructor(declaration: string | undefined, index: string | undefined) {
    this.#declaration = declaration
    this.#index = index
    this.objects = {
      putTree: (tree: ArtifactTree, hash: string): Promise<ArtifactObject> =>
        Promise.resolve({
          hash,
          path: `mem://objects/${hash}`,
          entryUrl: `mem://objects/${hash}/mod.js`,
        }),
      readTree: () => Promise.resolve(undefined),
      entryUrl: (hash: string) => `mem://objects/${hash}/mod.js`,
      list: () => Promise.resolve([]),
      removeTree: () => Promise.resolve(),
    }
  }

  forProfile(): ExtensionStore {
    return {
      readIndex: () => Promise.resolve(this.#index),
      appendIndex: () => Promise.resolve(),
      readClosure: () => Promise.resolve(undefined),
      writeClosure: () => Promise.resolve(),
      readDeclaration: () => Promise.resolve(this.#declaration),
      writeDeclaration: () => Promise.resolve(),
      removeAll: () => Promise.resolve(),
    }
  }

  profiles(): Promise<readonly string[]> {
    return Promise.resolve([])
  }

  recordProfileApproval(_name: string, _approval: DeploymentApproval): Promise<void> {
    return Promise.resolve()
  }

  writeProfileDescriptor(_name: string, _descriptor: ProfileArtifactDescriptor): Promise<void> {
    return Promise.resolve()
  }
}

function indexLine(
  id: string,
  hash: string,
  inject: readonly string[],
  provide: readonly string[] = [],
): string {
  return JSON.stringify({
    type: "install",
    id,
    purpose: `Purpose of ${id}`,
    hash,
    format: "source",
    link: "inline",
    scope: "profile",
    mount: "session",
    intent: { inject, provide },
    createdAt: "2026-01-01T00:00:00.000Z",
  })
}

function manifest(
  id: string,
  consumes: readonly string[],
  provides: readonly string[] = [],
): ExtensionManifest {
  return readExtensionManifest({
    id,
    purpose: `Purpose of ${id}`,
    format: "source",
    scope: "profile",
    entry: SOURCE,
    provides,
    consumes,
  })
}

Deno.test("un plan «antes» roto que el nodo nuevo repara se permite", async () => {
  // El consumidor declara una dependencia que nadie provee: el plan vigente no resuelve.
  const store = new PlanStore(
    `${
      JSON.stringify({
        v: 2,
        plugins: [{ id: "capabilities" }, { id: "consumer", hash: "a".repeat(16) }],
      })
    }\n`,
    `${indexLine("consumer", "a".repeat(16), ["http"])}\n`,
  )
  const view = await resolveInstallPlan({
    store,
    profile: "dev",
    manifest: manifest("http_provider", [], ["http"]),
    available: AVAILABLE,
  })
  assert(view !== undefined)
  // No hay plan «antes», y eso no impide instalar: el nodo nuevo provee la clave que faltaba.
  assertEquals(view.before, undefined)
  assert(view.beforeError !== undefined)
  assertEquals(view.error, undefined)
  assert(view.after !== undefined)
  assertEquals(view.after.nodes.map((node) => node.id), ["http_provider", "consumer"])
})

Deno.test("un plan «después» irresoluble se señala como error", async () => {
  const store = new PlanStore(
    `${JSON.stringify({ v: 2, plugins: [{ id: "capabilities" }] })}\n`,
    undefined,
  )
  const view = await resolveInstallPlan({
    store,
    profile: "dev",
    manifest: manifest("needs_http", ["http"]),
    available: AVAILABLE,
  })
  assert(view !== undefined)
  // El plan «antes» está vacío y resuelve; el «después» no: instalar dejaría el perfil sin arranque.
  assert(view.before !== undefined)
  assert(view.error !== undefined)
  assert(view.error.includes("http"))
  assertEquals(view.after, undefined)
  assertEquals(view.fingerprint, undefined)
})

Deno.test("sin declaración no hay plan que resolver", async () => {
  const store = new PlanStore(undefined, undefined)
  const view = await resolveInstallPlan({
    store,
    profile: "dev",
    manifest: manifest("line_count", []),
    available: AVAILABLE,
  })
  assertEquals(view, undefined)
})

Deno.test("el cierre aprobado entrega sus claves por ámbito", () => {
  const text = JSON.stringify({
    v: 1,
    fingerprint: "f".repeat(64),
    keys: ["tools", "http"],
    scopeKeys: { session: ["http", "tools"], profile: [], mode: [] },
    nodes: [],
  })
  assertEquals(readApprovedClosureScopeKeys(text), {
    session: ["http", "tools"],
    profile: [],
    mode: [],
  })
  // Un archivo que no es un cierre v1 no aporta claves: el despliegue falla cerrado.
  assertEquals(readApprovedClosureScopeKeys("{}"), undefined)
  assertEquals(readApprovedClosureScopeKeys(JSON.stringify({ v: 1 })), undefined)
  assertEquals(readApprovedClosureScopeKeys("not json"), undefined)
})
