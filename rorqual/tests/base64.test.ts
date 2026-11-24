/**
 * El codificador base64 del núcleo (D253).
 *
 * Se prueba con vectores conocidos y con bytes que no son texto: es el único punto donde el núcleo
 * podía depender de `btoa`/`atob`, así que la prueba fija la implementación y sus errores.
 */
import { assertEquals, assertThrows } from "@std/assert"
import { decodeBase64, encodeBase64 } from "../src/base64.ts"
import { HarnessError, HarnessErrorCode } from "../mod.ts"

const ENCODER = new TextEncoder()
const DECODER = new TextDecoder()

Deno.test("base64 codifica los vectores canónicos con relleno", () => {
  const vectors: readonly (readonly [string, string])[] = [
    ["", ""],
    ["f", "Zg=="],
    ["fo", "Zm8="],
    ["foo", "Zm9v"],
    ["foob", "Zm9vYg=="],
    ["fooba", "Zm9vYmE="],
    ["foobar", "Zm9vYmFy"],
  ]
  for (const [text, encoded] of vectors) {
    assertEquals(encodeBase64(ENCODER.encode(text)), encoded)
    assertEquals(DECODER.decode(decodeBase64(encoded)), text)
  }
})

Deno.test("base64 hace ida y vuelta con todos los valores de byte", () => {
  const bytes = new Uint8Array(256)
  for (let index = 0; index < bytes.length; index++) bytes[index] = index
  const encoded = encodeBase64(bytes)
  assertEquals([...decodeBase64(encoded)], [...bytes])
})

Deno.test("base64 tolera espacios en blanco al decodificar", () => {
  assertEquals(DECODER.decode(decodeBase64("aG9s\nYQ==")), "hola")
  assertEquals(DECODER.decode(decodeBase64(" aG9sYQ== ")), "hola")
})

Deno.test("base64 rechaza longitudes, rellenos y caracteres inválidos", () => {
  for (const invalid of ["a", "abc", "aG9sYQ=", "aG9sYQ===", "aG9sY!Q==", "Zh=="]) {
    const error = assertThrows(() => decodeBase64(invalid), HarnessError)
    assertEquals((error as HarnessError).code, HarnessErrorCode.INVALID_INPUT)
  }
  // Un texto vacío es un contenido válido de cero bytes.
  assertEquals(decodeBase64("").length, 0)
})
