/**
 * Pruebas de la recolección de árboles (A2.3, D224).
 *
 * La recolección borra lo que ninguna raíz nombra. Las raíces son los índices y los cierres de los
 * perfiles más los planes de las sesiones vivas del proceso; si una raíz no se puede leer, no se
 * borra nada.
 */
import { assertEquals, assertRejects } from "@std/assert"
import {
  type ArtifactTree,
  type Closure,
  collectArtifacts,
  type ExtensionStore,
  type ExtensionStoreFactory,
  readApprovedClosure,
} from "../mod.ts"

const A = "aaaaaaaaaaaaaaaa"
const B = "bbbbbbbbbbbbbbbb"
const C = "cccccccccccccccc"
const ORPHAN = "dddddddddddddddd"

function tree(): ArtifactTree {
  return { files: [{ path: "mod.js", content: "export const component = {}\n" }] }
}

function installLine(hash: string, id = "one"): string {
  return JSON.stringify({
    type: "install",
    id,
    purpose: "One",
    hash,
    format: "source",
    link: "inline",
    scope: "profile",
    mount: "session",
    intent: { inject: [], provide: [] },
    createdAt: "2026-01-01T00:00:00.000Z",
  })
}

class MemoryStore implements ExtensionStore {
  readonly factory: MemoryFactory
  readonly name: string

  constructor(factory: MemoryFactory, name: string) {
    this.factory = factory
    this.name = name
  }

  readIndex(): Promise<string | undefined> {
    if (this.factory.unreadable.has(this.name)) {
      return Promise.reject(new Error("the index is unreadable"))
    }
    const lines = this.factory.indexes.get(this.name) ?? []
    return Promise.resolve(lines.length === 0 ? undefined : `${lines.join("\n")}\n`)
  }

  appendIndex(line: string): Promise<void> {
    this.factory.indexes.set(this.name, [
      ...(this.factory.indexes.get(this.name) ?? []),
      line,
    ])
    return Promise.resolve()
  }

  readClosure(): Promise<string | undefined> {
    return Promise.resolve(this.factory.closures.get(this.name))
  }

  writeClosure(text: string): Promise<void> {
    this.factory.closures.set(this.name, text)
    return Promise.resolve()
  }

  readDeclaration(): Promise<string | undefined> {
    return Promise.resolve(undefined)
  }

  writeDeclaration(): Promise<void> {
    return Promise.resolve()
  }

  removeAll(): Promise<void> {
    return Promise.resolve()
  }
}

class MemoryFactory implements ExtensionStoreFactory {
  readonly trees = new Map<string, ArtifactTree>()
  readonly indexes = new Map<string, string[]>()
  readonly closures = new Map<string, string>()
  readonly unreadable = new Set<string>()
  readonly objects = {
    putTree: (tree: ArtifactTree, hash: string) => {
      this.trees.set(hash, tree)
      return Promise.resolve({ hash, path: hash, entryUrl: `mem://${hash}/mod.js` })
    },
    readTree: (hash: string) => Promise.resolve(this.trees.get(hash)),
    entryUrl: (hash: string) => `mem://${hash}/mod.js`,
    list: () => Promise.resolve([...this.trees.keys()]),
    removeTree: (hash: string) => {
      this.trees.delete(hash)
      return Promise.resolve()
    },
  }

  forProfile(name: string): ExtensionStore {
    return new MemoryStore(this, name)
  }

  profiles(): Promise<readonly string[]> {
    const names = new Set([...this.indexes.keys(), ...this.closures.keys()])
    return Promise.resolve([...names].sort())
  }

  recordProfileApproval(): Promise<void> {
    return Promise.resolve()
  }

  writeProfileDescriptor(): Promise<void> {
    return Promise.resolve()
  }
}

function approved(hashes: readonly string[]): string {
  return JSON.stringify({
    v: 1,
    fingerprint: "0".repeat(64),
    nodes: hashes.map((hash) => ({ id: hash, hash })),
  })
}

function livePlan(hashes: readonly string[]): Closure {
  return {
    nodes: hashes.map((hash) => ({
      id: hash,
      hash,
      mount: "session" as const,
      link: "inline" as const,
      provides: [],
      consumes: [],
      disabled: false,
    })),
    inactive: [],
    keys: [],
    scopeKeys: {},
    fingerprint: "0".repeat(64),
  }
}

Deno.test("recolección: conserva índice, cierre y plan vivo; retira el huérfano", async () => {
  const store = new MemoryFactory()
  for (const hash of [A, B, C, ORPHAN]) store.trees.set(hash, tree())
  store.indexes.set("dev", [installLine(A)])
  store.closures.set("dev", approved([B]))
  const result = await collectArtifacts({ store, live: [livePlan([C])] })
  assertEquals([...result.removed], [ORPHAN])
  assertEquals([...result.kept].sort(), [A, B, C])
  assertEquals([...store.trees.keys()].sort(), [A, B, C])
  assertApproved(store.closures.get("dev")!, B)
})

Deno.test("recolección: un objeto compartido por dos perfiles no se retira con uno", async () => {
  const store = new MemoryFactory()
  store.trees.set(A, tree())
  store.indexes.set("ana", [installLine(A)])
  store.indexes.set("bruno", [installLine(A)])
  // Ana retira su artefacto; bruno lo conserva y el objeto sigue siendo raíz.
  store.indexes.set("ana", [JSON.stringify({ type: "remove", id: "one", createdAt: "2026" })])
  const result = await collectArtifacts({ store })
  assertEquals(result.removed, [])
  assertEquals(store.trees.has(A), true)
})

Deno.test("recolección: un cierre conserva un árbol que el índice ya no declara", async () => {
  const store = new MemoryFactory()
  store.trees.set(A, tree())
  store.indexes.set("dev", [JSON.stringify({ type: "remove", id: "one", createdAt: "2026" })])
  store.closures.set("dev", approved([A]))
  const result = await collectArtifacts({ store })
  assertEquals(result.removed, [])
  assertEquals(store.trees.has(A), true)
})

Deno.test("recolección: una raíz ilegible aborta sin borrar nada", async () => {
  const store = new MemoryFactory()
  store.trees.set(A, tree())
  store.trees.set(ORPHAN, tree())
  store.indexes.set("dev", [installLine(A)])
  store.unreadable.add("dev")
  await assertRejects(() => collectArtifacts({ store }), Error, "unreadable")
  assertEquals([...store.trees.keys()].sort(), [A, ORPHAN])
})

function assertApproved(text: string, hash: string): void {
  const approvedClosure = readApprovedClosure(text)
  assertEquals(approvedClosure?.fingerprint, "0".repeat(64))
  assertEquals(text.includes(hash), true)
}
