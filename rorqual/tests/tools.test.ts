import { assertEquals, assertThrows } from "@std/assert"
import { calculateTool } from "../mod.ts"

Deno.test("calculate tool evaluates safe arithmetic", async () => {
  const tool = calculateTool()
  assertEquals(await tool.execute({ expression: "2 * (20 + 1)" }), 42)
  assertEquals(await tool.execute({ expression: "-4 / 2" }), -2)
  assertThrows(() => tool.execute({ expression: "1 + nope" }), Error)
})
