/**
 * Pruebas de los modos de terceros (B.2, D208, D214, D219).
 *
 * Un modo del store es una `Composition` importada y validada; el perfil manda —solo se registra lo
 * declarado e instalado— y un artefacto no puede pisar un modo de primera parte.
 */
import { assertEquals, assertRejects } from "@std/assert"
import type { ModuleImporter } from "@rorqual/stroma"
import {
  type ArtifactTree,
  artifactTreeHash,
  type ExtensionStore,
  type ExtensionStoreFactory,
  readExtensionIndex,
} from "@rorqual/harness"
import { resolveModeRegistry } from "../src/mode-plugin.ts"
import { defaultModes } from "../src/modes/modes.ts"
import type { Composition, LauncherPorts } from "../src/contracts.ts"
import { LauncherError } from "../src/errors.ts"

const TREE = tree()
const HASH = await artifactTreeHash(TREE)

function tree(label = "echo"): ArtifactTree {
  return { files: [{ path: "mod.js", content: `export const label = ${JSON.stringify(label)}\n` }] }
}

function mode(overrides: Partial<Composition<LauncherPorts>> = {}): Composition<LauncherPorts> {
  return {
    name: "echo",
    description: "Echo mode",
    flags: [{ name: "greeting", kind: "string", description: "Greeting" }],
    ports: [],
    provides: ["echo.ready"],
    components: () => ["echo"],
    mount: () => [],
    start: async () => {},
    ...overrides,
  }
}

function indexLine(id: string, hash: string, overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: "install",
    id,
    purpose: `Purpose of ${id}`,
    hash,
    format: "source",
    link: "inline",
    scope: "profile",
    mount: "mode",
    intent: { inject: [], provide: ["echo.ready"] },
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  })
}

function storeWith(index: string, treeContent = TREE, hash = HASH): {
  factory: ExtensionStoreFactory
  objects: Map<string, ArtifactTree>
} {
  const objects = new Map<string, ArtifactTree>([[hash, treeContent]])
  const profile: ExtensionStore = {
    readIndex: () => Promise.resolve(index.length === 0 ? undefined : index),
    appendIndex: () => Promise.resolve(),
    readClosure: () => Promise.resolve(undefined),
    writeClosure: () => Promise.resolve(),
    readDeclaration: () => Promise.resolve(undefined),
    writeDeclaration: () => Promise.resolve(),
    removeAll: () => Promise.resolve(),
  }
  const factory: ExtensionStoreFactory = {
    forProfile: () => profile,
    objects: {
      putTree: (value, root) => {
        objects.set(root, value)
        return Promise.resolve({ hash: root, path: root, entryUrl: `mem://objects/${root}/mod.js` })
      },
      readTree: (root) => Promise.resolve(objects.get(root)),
      entryUrl: (root) => `mem://objects/${root}/mod.js`,
      list: () => Promise.resolve([...objects.keys()]),
      removeTree: (root) => {
        objects.delete(root)
        return Promise.resolve()
      },
    },
    profiles: () => Promise.resolve(["dev"]),
    recordProfileApproval: () => Promise.resolve(),
    writeProfileDescriptor: () => Promise.resolve(),
  }
  return { factory, objects }
}

function importerFor(module: unknown): ModuleImporter {
  return (url) => {
    if (!url.includes("/mod.js")) return Promise.reject(new Error(`unexpected url ${url}`))
    return Promise.resolve(module)
  }
}

function readIndex(text: string) {
  return text.length === 0 ? [] : readExtensionIndex(text).entries
}

Deno.test("modo de terceros: se importa, valida y superpone al registro", async () => {
  const { factory } = storeWith(indexLine("echo", HASH))
  const resolved = await resolveModeRegistry({
    registry: defaultModes(),
    plugins: [{ id: "capabilities" }, { id: "echo", hash: HASH }],
    index: readIndex(indexLine("echo", HASH)),
    store: factory,
    importer: importerFor({ default: mode() }),
  })
  const echo = resolved.registry.get("echo")
  assertEquals(echo?.description, "Echo mode")
  assertEquals(echo?.flags[0]?.name, "greeting")
  assertEquals(echo?.provides, ["echo.ready"])
  assertEquals(resolved.active, ["echo"])
  // Los built-ins siguen en el registro.
  assertEquals(resolved.registry.has("serve"), true)
})

Deno.test("modo de terceros: no se registra sin instalar, sin declarar o deshabilitado", async () => {
  const { factory } = storeWith("")
  const plugins = [{ id: "capabilities" as const }, { id: "echo", hash: HASH }]
  const none = await resolveModeRegistry({
    registry: defaultModes(),
    plugins,
    index: [],
    store: factory,
    importer: importerFor({ default: mode() }),
  })
  assertEquals(none.registry.has("echo"), false)
  assertEquals(none.active, [])

  const disabled = await resolveModeRegistry({
    registry: defaultModes(),
    plugins: [{ id: "capabilities" }, { id: "echo", hash: HASH, disabled: true }],
    index: readIndex(indexLine("echo", HASH)),
    store: factory,
    importer: importerFor({ default: mode() }),
  })
  assertEquals(disabled.registry.has("echo"), false)
})

Deno.test("modo de terceros: no pisa un modo de primera parte (D219)", async () => {
  const { factory } = storeWith(indexLine("serve", HASH))
  const error = await assertRejects(
    () =>
      resolveModeRegistry({
        registry: defaultModes(),
        plugins: [{ id: "capabilities" }, { id: "serve", hash: HASH }],
        index: readIndex(indexLine("serve", HASH)),
        store: factory,
        importer: importerFor({ default: mode({ name: "serve" }) }),
      }),
    LauncherError,
  )
  assertEquals((error as LauncherError).code, "invalid_plan")
  assertEquals((error as LauncherError).message.includes("first-party"), true)
})

Deno.test("modo de terceros: el nombre, el mount y la raíz se validan", async () => {
  const { factory } = storeWith(indexLine("echo", HASH))
  const base = {
    registry: defaultModes(),
    plugins: [{ id: "capabilities" as const }, { id: "echo", hash: HASH }],
    index: readIndex(indexLine("echo", HASH)),
    store: factory,
  }
  const wrongName = await assertRejects(
    () =>
      resolveModeRegistry({ ...base, importer: importerFor({ default: mode({ name: "other" }) }) }),
    LauncherError,
  )
  assertEquals((wrongName as LauncherError).message.includes("name must match"), true)

  const noMount = await assertRejects(
    () =>
      resolveModeRegistry({
        ...base,
        importer: importerFor({ default: { ...mode(), mount: undefined } }),
      }),
    LauncherError,
  )
  assertEquals((noMount as LauncherError).message.includes("mount function"), true)

  const undeclaredProvide = await assertRejects(
    () =>
      resolveModeRegistry({
        ...base,
        importer: importerFor({ default: mode({ provides: ["echo.ready", "extra"] }) }),
      }),
    LauncherError,
  )
  assertEquals((undeclaredProvide as LauncherError).message.includes("does not declare"), true)

  const tampered = storeWith(indexLine("echo", HASH), tree("other"))
  const badRoot = await assertRejects(
    () =>
      resolveModeRegistry({
        ...base,
        store: tampered.factory,
        importer: importerFor({ default: mode() }),
      }),
    LauncherError,
  )
  assertEquals((badRoot as LauncherError).message.includes("does not match its root"), true)
})

Deno.test("modo de terceros: sin importador o sin store falla cerrado", async () => {
  const { factory } = storeWith(indexLine("echo", HASH))
  const noImporter = await assertRejects(
    () =>
      resolveModeRegistry({
        registry: defaultModes(),
        plugins: [{ id: "capabilities" }, { id: "echo", hash: HASH }],
        index: readIndex(indexLine("echo", HASH)),
        store: factory,
      }),
    LauncherError,
  )
  assertEquals((noImporter as LauncherError).message.includes("no module importer"), true)

  const noStore = await assertRejects(
    () =>
      resolveModeRegistry({
        registry: defaultModes(),
        plugins: [{ id: "capabilities" }, { id: "echo", hash: HASH }],
        index: readIndex(indexLine("echo", HASH)),
        importer: importerFor({ default: mode() }),
      }),
    LauncherError,
  )
  assertEquals((noStore as LauncherError).message.includes("extension store"), true)
})
