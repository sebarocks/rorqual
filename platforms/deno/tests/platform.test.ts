/**
 * Comportamiento propio de la plataforma Deno que el contrato compartido no puede expresar.
 *
 * El contrato fija la frontera común; aquí quedan las cosas que solo tienen sentido con el host
 * de Deno: su semántica de rutas, su entorno y el bind síncrono de `Deno.serve`.
 */
import { assert, assertEquals } from "../../../tools/platform-contract/assert.ts"
import { denoEnvironment, denoPathStyle, denoServe, denoTerminal } from "../mod.ts"

Deno.test("denoPathStyle sigue al sistema operativo", () => {
  assertEquals(denoPathStyle, Deno.build.os === "windows" ? "win32" : "posix")
})

Deno.test("denoEnvironment entrega el entorno del proceso", () => {
  Deno.env.set("RORQUAL_PLATFORM_TEST", "deno")
  try {
    assertEquals(denoEnvironment().RORQUAL_PLATFORM_TEST, "deno")
  } finally {
    Deno.env.delete("RORQUAL_PLATFORM_TEST")
  }
})

Deno.test("denoTerminal solo entrega hechos allowlisted y saneados", () => {
  const facts = denoTerminal.facts(["os", "arch", "shell", "PATH", "HOME", "TERM"])
  assertEquals(facts.os, Deno.build.os)
  assertEquals(facts.arch, Deno.build.arch)
  assertEquals("PATH" in facts, false)
  assertEquals("HOME" in facts, false)
  assertEquals(typeof denoTerminal.interactive, "boolean")
  for (const value of Object.values(facts)) {
    assertEquals(value.includes("\n"), false)
    assert(value.length <= 120, "a fact must be clipped")
  }
})

Deno.test("denoServe falla de forma síncrona si el puerto está ocupado", async () => {
  const bound = Promise.withResolvers<{ hostname: string; port: number }>()
  const first = denoServe({
    hostname: "127.0.0.1",
    port: 0,
    signal: new AbortController().signal,
    onListen: (address) => bound.resolve(address),
  }, () => Promise.resolve(new Response("ok")))
  try {
    const address = await bound.promise
    let threw = false
    try {
      denoServe({
        hostname: "127.0.0.1",
        port: address.port,
        signal: new AbortController().signal,
        onListen: () => {},
      }, () => Promise.resolve(new Response("occupied")))
    } catch {
      threw = true
    }
    assert(threw, "denoServe should throw synchronously when the port is taken")
  } finally {
    await first.shutdown()
  }
})
