/** El cierre del perfil: aristas, orden, completitud, huella y diff (D209, D225). */
import { assertEquals } from "@std/assert"
import {
  ClosureError,
  type ClosureInput,
  type DeclaredNode,
  diffClosures,
  type InstalledNode,
  resolveClosure,
} from "../src/capabilities/closure.ts"

const HASH = "0123456789abcdef"
const OTHER = "fedcba9876543210"

function node(id: string, options: Partial<InstalledNode> = {}): InstalledNode {
  return { id, mount: "session", provides: [], consumes: [], ...options }
}

function declared(id: string, options: Omit<DeclaredNode, "id"> = {}): DeclaredNode {
  return { id, ...options }
}

async function failureOf(input: ClosureInput): Promise<ClosureError> {
  try {
    await resolveClosure(input)
  } catch (error) {
    if (error instanceof ClosureError) return error
    throw error
  }
  throw new Error("expected the closure to fail")
}

Deno.test("closure: un proveedor se monta antes que su consumidor", async () => {
  const closure = await resolveClosure({
    declared: [declared("surface"), declared("carrier")],
    installed: [
      node("surface", { mount: "profile", consumes: ["http"] }),
      node("carrier", { mount: "profile", provides: ["http"] }),
    ],
  })
  assertEquals(closure.nodes.map((entry) => entry.id), ["carrier", "surface"])
})

Deno.test("closure: un proveedor de otro ámbito no satisface", async () => {
  const error = await failureOf({
    declared: [declared("surface"), declared("carrier")],
    installed: [
      node("surface", { mount: "profile", consumes: ["http"] }),
      node("carrier", { mount: "session", provides: ["http"] }),
    ],
  })
  assertEquals(error.code, "unmet_consumes")
  assertEquals(error.message.includes("another mount scope"), true)
  assertEquals(error.message.includes("carrier"), true)
})

Deno.test("closure: availableByMount satisface cada ámbito por separado", async () => {
  const closure = await resolveClosure({
    declared: [declared("session-node"), declared("surface")],
    installed: [
      node("session-node", { mount: "session", consumes: ["session"] }),
      node("surface", { mount: "profile", consumes: ["http"] }),
    ],
    availableByMount: { session: ["session"], profile: ["http"] },
  })
  assertEquals(closure.nodes.map((entry) => entry.id), ["session-node", "surface"])
  assertEquals(closure.scopeKeys.session, ["session"])
  assertEquals(closure.scopeKeys.profile, ["http"])
  assertEquals(closure.keys, ["http", "session"])
})

Deno.test("closure: sin aristas el orden es el de declaración y la huella no cambia", async () => {
  const first = await resolveClosure({
    declared: [declared("b"), declared("a"), declared("c")],
    installed: [node("a"), node("b"), node("c")],
  })
  const reordered = await resolveClosure({
    declared: [declared("c"), declared("a"), declared("b")],
    installed: [node("c"), node("b"), node("a")],
  })
  // El desempate es la declaración: el orden escrito a mano se conserva si ya es válido.
  assertEquals(first.nodes.map((entry) => entry.id), ["b", "a", "c"])
  assertEquals(reordered.nodes.map((entry) => entry.id), ["c", "a", "b"])
  // La huella no depende del orden: es el mismo conjunto.
  assertEquals(first.fingerprint, reordered.fingerprint)
})

Deno.test("closure: una clave del árbol raíz satisface el consumo sin nodo que la publique", async () => {
  const closure = await resolveClosure({
    declared: [declared("notes")],
    installed: [node("notes", { consumes: ["session"] })],
    available: ["session"],
  })
  assertEquals(closure.keys, ["session"])
})

Deno.test("closure: declarado y no instalado es error del plan", async () => {
  const error = await failureOf({
    declared: [declared("missing", { hash: HASH })],
    installed: [],
  })
  assertEquals(error.code, "not_installed")
  assertEquals(error.message.includes("missing"), true)
  assertEquals(error.message.includes("not a disabled one"), true)
})

Deno.test("closure: el hash declarado tiene que ser el instalado", async () => {
  const error = await failureOf({
    declared: [declared("notes", { hash: HASH })],
    installed: [node("notes", { hash: OTHER })],
  })
  assertEquals(error.code, "hash_mismatch")
  assertEquals(error.message.includes(HASH), true)
  assertEquals(error.message.includes(OTHER), true)

  const builtin = await failureOf({
    declared: [declared("capabilities", { hash: HASH })],
    installed: [node("capabilities")],
  })
  assertEquals(builtin.code, "hash_mismatch")
  assertEquals(builtin.message.includes("builtin"), true)

  const matching = await resolveClosure({
    declared: [declared("notes", { hash: HASH })],
    installed: [node("notes", { hash: HASH })],
  })
  assertEquals(matching.nodes[0]?.hash, HASH)
})

Deno.test("closure: un consumo sin proveedor en el cierre es error y nombra la clave", async () => {
  const error = await failureOf({
    declared: [declared("surface")],
    installed: [node("surface", { consumes: ["http"] })],
  })
  assertEquals(error.code, "unmet_consumes")
  assertEquals(error.message.includes("surface"), true)
  assertEquals(error.message.includes('"http"'), true)
})

Deno.test("closure: el proveedor deshabilitado se nombra como tal", async () => {
  const error = await failureOf({
    declared: [declared("surface"), declared("carrier", { disabled: true })],
    installed: [
      node("surface", { consumes: ["http"] }),
      node("carrier", { provides: ["http"] }),
    ],
  })
  assertEquals(error.code, "unmet_consumes")
  assertEquals(error.message.includes("disabled carrier"), true)
})

Deno.test("closure: un proveedor instalado que el perfil no declara no satisface el cierre", async () => {
  const error = await failureOf({
    declared: [declared("surface")],
    installed: [
      node("surface", { consumes: ["http"] }),
      node("carrier", { provides: ["http"] }),
    ],
  })
  assertEquals(error.code, "unmet_consumes")
  assertEquals(error.message.includes("does not declare"), true)
})

Deno.test("closure: un ciclo es error del plan y nombra sus nodos", async () => {
  const error = await failureOf({
    declared: [declared("a"), declared("b"), declared("c")],
    installed: [
      node("a", { provides: ["x"], consumes: ["y"] }),
      node("b", { provides: ["y"], consumes: ["z"] }),
      node("c", { provides: ["z"], consumes: ["x"] }),
    ],
  })
  assertEquals(error.code, "cycle")
  assertEquals(error.message.includes("a, b, c"), true)
})

Deno.test("closure: un deshabilitado no entra en el orden ni publica claves", async () => {
  const closure = await resolveClosure({
    declared: [declared("surface"), declared("carrier", { disabled: true })],
    installed: [
      node("surface", { consumes: ["session"] }),
      node("carrier", { provides: ["http"] }),
    ],
    available: ["session"],
  })
  assertEquals(closure.nodes.map((entry) => entry.id), ["surface"])
  assertEquals(closure.inactive.map((entry) => entry.id), ["carrier"])
  assertEquals(closure.inactive[0]?.disabled, true)
  assertEquals(closure.keys.includes("http"), false)
})

Deno.test("closure: un id repetido invalida el plan y el catálogo", async () => {
  const twice = await failureOf({
    declared: [declared("a"), declared("a")],
    installed: [node("a")],
  })
  assertEquals(twice.code, "duplicate_node")
  assertEquals(twice.message.includes("twice"), true)

  const catalog = await failureOf({
    declared: [declared("a")],
    installed: [node("a"), node("a", { hash: HASH })],
  })
  assertEquals(catalog.code, "duplicate_node")
  assertEquals(catalog.message.includes("catalog"), true)
})

Deno.test("closure: la huella cubre el estado y no el orden, y el diff compara lo mismo", async () => {
  const before = await resolveClosure({
    declared: [declared("carrier"), declared("notes", { hash: HASH })],
    installed: [node("carrier", { provides: ["http"] }), node("notes", { hash: HASH })],
  })
  assertEquals(/^[0-9a-f]{64}$/.test(before.fingerprint), true)

  const sameSet = await resolveClosure({
    declared: [declared("notes", { hash: HASH }), declared("carrier")],
    installed: [node("notes", { hash: HASH }), node("carrier", { provides: ["http"] })],
  })
  assertEquals(sameSet.fingerprint, before.fingerprint)
  assertEquals(diffClosures(before, sameSet), { added: [], removed: [], changed: [] })

  const after = await resolveClosure({
    declared: [declared("carrier"), declared("notes", { hash: OTHER }), declared("extra")],
    installed: [
      node("carrier", { provides: ["http"] }),
      node("notes", { hash: OTHER }),
      node("extra"),
    ],
  })
  assertEquals(after.fingerprint === before.fingerprint, false)
  assertEquals(diffClosures(before, after), {
    added: ["extra"],
    removed: [],
    changed: ["notes"],
  })
  assertEquals(diffClosures(after, before), {
    added: [],
    removed: ["extra"],
    changed: ["notes"],
  })
})

Deno.test("closure: deshabilitar cambia la huella sin cambiar los nodos", async () => {
  const enabled = await resolveClosure({
    declared: [declared("a")],
    installed: [node("a", { provides: ["x"] })],
  })
  const disabled = await resolveClosure({
    declared: [declared("a", { disabled: true })],
    installed: [node("a", { provides: ["x"] })],
  })
  assertEquals(enabled.fingerprint === disabled.fingerprint, false)
  assertEquals(diffClosures(enabled, disabled).changed, ["a"])
})
