import { assertEquals, assertStrictEquals, assertThrows } from "@std/assert"
import { Context, ErrorCode, FiberState, StromaError } from "@rorqual/stroma"

Deno.test("el contexto raíz es su propio root", () => {
  const root = Context.create()
  assertStrictEquals(root.root, root)
})

Deno.test("los contextos derivados forman una cadena de prototipos", () => {
  const root = Context.create()
  const child = root.derive()
  const grandchild = child.derive()

  assertStrictEquals(child.root, root)
  assertStrictEquals(grandchild.root, root)
  assertStrictEquals(Object.getPrototypeOf(child), root)
  assertStrictEquals(Object.getPrototypeOf(grandchild), child)
})

Deno.test("cada contexto derivado tiene su propia fiber enlazada al padre", () => {
  const root = Context.create()
  const child = root.derive()
  const grandchild = child.derive()

  assertStrictEquals(child.fiber.parent, root.fiber)
  assertStrictEquals(grandchild.fiber.parent, child.fiber)
  assertEquals(new Set([root.fiber.uid, child.fiber.uid, grandchild.fiber.uid]).size, 3)
})

Deno.test("un efecto se atribuye a la fiber del contexto que lo crea", async () => {
  const root = Context.create()
  const child = root.derive()
  const log: string[] = []

  root.effect(() => () => void log.push("root"))
  child.effect(() => () => void log.push("child"))

  assertEquals(root.fiber.pendingEffects, 1)
  assertEquals(child.fiber.pendingEffects, 1)

  await child.fiber.dispose()
  assertEquals(log, ["child"])
  assertEquals(root.fiber.pendingEffects, 1)

  await root.fiber.dispose()
  assertEquals(log, ["child", "root"])
})

Deno.test("un contexto no puede instalar efectos tras el teardown de su fiber", async () => {
  const root = Context.create()
  const child = root.derive()

  await child.fiber.dispose()

  const error = assertThrows(() => child.effect(() => {}), StromaError)
  assertEquals(error.code, ErrorCode.INACTIVE_FIBER)
  assertEquals(child.fiber.state, FiberState.DISPOSED)
  assertEquals(child.fiber.uid, null)
})
