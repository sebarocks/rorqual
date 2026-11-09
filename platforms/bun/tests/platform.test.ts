/**
 * Comportamiento propio de la plataforma Bun que el contrato compartido no puede expresar.
 *
 * Bun comparte `fs`, sesiones y DNS con Node; lo que cambia es el proceso, el servidor, la entrada
 * y el entorno. Aquí se fija lo que el contrato no ve: que `Bun.serve` informe la dirección antes
 * de devolver el handle y que el entorno del proceso llegue al puerto.
 */
import { test } from "bun:test"
import { assertEquals } from "../../../tools/platform-contract/assert.ts"
import { bunEnvironment, bunPathStyle, bunServe, bunTerminal } from "../mod.ts"

test("bunPathStyle sigue a process.platform", () => {
  assertEquals(bunPathStyle, process.platform === "win32" ? "win32" : "posix")
})

test("bunEnvironment entrega el entorno del proceso", () => {
  process.env.RORQUAL_PLATFORM_TEST = "bun"
  try {
    assertEquals(bunEnvironment().RORQUAL_PLATFORM_TEST, "bun")
  } finally {
    delete process.env.RORQUAL_PLATFORM_TEST
  }
})

test("bunTerminal solo entrega hechos allowlisted y saneados", () => {
  const facts = bunTerminal.facts(["os", "arch", "shell", "PATH", "HOME", "TERM"])
  assertEquals(facts.os, process.platform)
  assertEquals(facts.arch, process.arch)
  assertEquals("PATH" in facts, false)
  assertEquals("HOME" in facts, false)
  assertEquals(typeof bunTerminal.interactive, "boolean")
  for (const value of Object.values(facts)) {
    assertEquals(value.includes("\n"), false)
    assertEquals(value.length <= 120, true)
  }
})

test("bunServe avisa la dirección antes de devolver el handle", async () => {
  let address: { hostname: string; port: number } | undefined
  const server = bunServe({
    hostname: "127.0.0.1",
    port: 0,
    onListen: (value) => {
      address = value
    },
  }, () => new Response("ok"))
  try {
    assertEquals(address?.hostname, "127.0.0.1")
    assertEquals(typeof address?.port, "number")
    const response = await fetch(`http://127.0.0.1:${address!.port}/`)
    assertEquals(await response.text(), "ok")
  } finally {
    await server.shutdown()
  }
})
