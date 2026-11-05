/**
 * Pruebas de M5: la declaración de capacidades de una plataforma.
 *
 * El lector es la puerta de la declaración: una plataforma no puede omitir una capacidad, inventar
 * una clave ni dejar un valor sin decidir. La lista de claves es cerrada a propósito: añadir una
 * capacidad al contrato debe romper las tres plataformas hasta que la declaren.
 */
import { assertEquals, assertThrows } from "@std/assert"
import { PLATFORM_CAPABILITIES, readPlatformCapabilities } from "../mod.ts"
import { PLATFORM_CONTRACT_CAPABILITIES } from "../../tools/platform-contract/contract.ts"

/** Declaración completa de una plataforma con todos los puertos del contrato. */
const COMPLETE = {
  fs: true,
  sessions: true,
  shell: true,
  http: true,
  extensions: true,
  mcp: true,
  sandbox: false,
} as const

Deno.test("la lista canónica y la del contrato de plataforma no divergen", () => {
  assertEquals(
    [...PLATFORM_CAPABILITIES].sort(),
    [...PLATFORM_CONTRACT_CAPABILITIES].sort(),
  )
})

Deno.test("readPlatformCapabilities acepta la declaración completa y la congela", () => {
  const declared = readPlatformCapabilities(COMPLETE)

  assertEquals(Object.keys(declared).sort(), [...PLATFORM_CAPABILITIES].sort())
  assertEquals(declared, COMPLETE)
  assertEquals(Object.isFrozen(declared), true)
})

Deno.test("readPlatformCapabilities rechaza una capacidad ausente", () => {
  assertThrows(
    () =>
      readPlatformCapabilities({
        fs: true,
        sessions: true,
        shell: true,
        http: true,
        extensions: true,
        mcp: true,
      }),
    TypeError,
    'platform capability "sandbox" must be a boolean',
  )
})

Deno.test("readPlatformCapabilities rechaza una capacidad desconocida", () => {
  assertThrows(
    () => readPlatformCapabilities({ ...COMPLETE, acp: true }),
    TypeError,
    "unknown platform capability: acp",
  )
})

Deno.test("readPlatformCapabilities rechaza un valor que no es booleano", () => {
  assertThrows(
    () => readPlatformCapabilities({ ...COMPLETE, sandbox: "no" }),
    TypeError,
    'platform capability "sandbox" must be a boolean',
  )
})

Deno.test("readPlatformCapabilities rechaza una forma que no es un objeto", () => {
  for (const value of [null, undefined, [], "capabilities", 3]) {
    assertThrows(
      () => readPlatformCapabilities(value),
      TypeError,
      "platform capabilities must be an object",
    )
  }
})
