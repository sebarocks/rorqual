/**
 * Pruebas de M4a: la huella del input que acompaña al registro de una aprobación.
 *
 * La huella tiene que ser estable entre órdenes de claves y entre runtimes, y no puede inventarse
 * para un valor que no es JSON. Lo que protege es que dos operaciones idénticas se reconozcan sin
 * guardar el input completo (M4b) y que un valor ilegible no rompa la escritura del registro.
 */
import { assertEquals, assertNotEquals } from "@std/assert"
import { approvalInputDigest, canonicalJson } from "../src/capabilities/approval-audit.ts"

Deno.test("canonicalJson ordena las claves y replica a JSON", () => {
  assertEquals(canonicalJson({ b: 1, a: 2 }), canonicalJson({ a: 2, b: 1 }))
  assertEquals(canonicalJson({ a: [1, "x", null, true] }), '{"a":[1,"x",null,true]}')
  // Como `JSON.stringify`: los valores que no son JSON desaparecen de un objeto y son `null` en un
  // array; un número no finito es `null`.
  assertEquals(canonicalJson({ a: undefined, b: 1 }), '{"b":1}')
  assertEquals(canonicalJson([undefined, () => 1]), "[null,null]")
  assertEquals(canonicalJson(Number.NaN), "null")
  assertEquals(canonicalJson(1n), undefined)
  assertEquals(canonicalJson(undefined), undefined)
})

Deno.test("approvalInputDigest es estable y distingue inputs", async () => {
  const first = await approvalInputDigest({ command: "ls", args: ["-a"] })
  const second = await approvalInputDigest({ args: ["-a"], command: "ls" })
  assertEquals(first, second)
  assertEquals(typeof first === "string" && /^[0-9a-f]{64}$/.test(first), true)
  assertNotEquals(first, await approvalInputDigest({ command: "rm" }))
})

Deno.test("approvalInputDigest no inventa una huella para lo que no es JSON", async () => {
  assertEquals(await approvalInputDigest(undefined), undefined)
  assertEquals(await approvalInputDigest(1n), undefined)
  const circular: Record<string, unknown> = {}
  circular.self = circular
  assertEquals(await approvalInputDigest(circular), undefined)
})
