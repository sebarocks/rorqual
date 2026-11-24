/**
 * Base64 del núcleo, sin APIs del host (D253).
 *
 * El esquema de las tools binarias y el input de su aprobación necesitan base64, y `btoa`/`atob` no
 * son universales para bytes grandes (`atob` no existe en todos los runtimes y `btoa` trabaja con
 * cadenas de un byte por carácter), mientras que `Uint8Array.toBase64` tampoco está en todos. Este
 * codificador es el único punto de la fase donde una API del host podía colarse en el núcleo: la
 * comprobación de puertos del núcleo no lo detectaría, porque no es un global del proceso ni un
 * módulo de plataforma.
 *
 * La decodificación es estricta: ignora espacios en blanco —una línea larga se puede pegar con
 * saltos— y rechaza longitudes, rellenos o caracteres que no sean base64, con `invalid_input` para
 * que la tool lo devuelva como error del modelo y no como un fallo del harness.
 */
import { HarnessError, HarnessErrorCode } from "./errors.ts"

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

/** Valor de cada carácter del alfabeto, o `-1` si no pertenece a base64. */
const VALUES: readonly number[] = (() => {
  const table = new Array<number>(128).fill(-1)
  for (let index = 0; index < ALPHABET.length; index++) {
    table[ALPHABET.charCodeAt(index)] = index
  }
  return table
})()

/** Codifica bytes como base64 estándar con relleno. */
export function encodeBase64(bytes: Uint8Array): string {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError("base64 requires a Uint8Array")
  }
  let output = ""
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index]!
    const second = bytes[index + 1]
    const third = bytes[index + 2]
    output += ALPHABET[first >> 2]
    output += ALPHABET[((first & 0b11) << 4) | ((second ?? 0) >> 4)]
    output += second === undefined ? "=" : ALPHABET[((second & 0b1111) << 2) | ((third ?? 0) >> 6)]
    output += third === undefined ? "=" : ALPHABET[third & 0b111111]
  }
  return output
}

/**
 * Decodifica base64 estándar, tolerando espacios en blanco y exigiendo relleno correcto.
 *
 * Un texto vacío es un contenido válido de cero bytes.
 */
export function decodeBase64(text: string): Uint8Array {
  if (typeof text !== "string") {
    throw new TypeError("base64 requires a string")
  }
  const compact = text.replace(/\s+/g, "")
  if (compact.length % 4 !== 0) {
    throw invalid("base64 length is not a multiple of 4")
  }
  const padding = compact.endsWith("==") ? 2 : compact.endsWith("=") ? 1 : 0
  if (padding > 0 && compact.length === 0) throw invalid("base64 padding without content")
  const bytes = new Uint8Array((compact.length / 4) * 3 - padding)
  let offset = 0
  for (let index = 0; index < compact.length; index += 4) {
    const last = index + 4 === compact.length
    const a = valueOf(compact[index]!)
    const b = valueOf(compact[index + 1]!)
    const cChar = compact[index + 2]!
    const dChar = compact[index + 3]!
    // El relleno solo puede cerrar el último grupo, y solo en las dos últimas posiciones.
    const c = cChar === "=" ? 0 : valueOf(cChar)
    const d = dChar === "=" ? 0 : valueOf(dChar)
    if (cChar === "=" && (!last || dChar !== "=")) throw invalid("base64 padding is misplaced")
    if (dChar === "=" && !last) throw invalid("base64 padding is misplaced")
    if (cChar === "=" && (b & 0b1111) !== 0) throw invalid("base64 has non-zero trailing bits")
    if (dChar === "=" && cChar !== "=" && (c & 0b11) !== 0) {
      throw invalid("base64 has non-zero trailing bits")
    }
    bytes[offset++] = (a << 2) | (b >> 4)
    if (offset < bytes.length) bytes[offset++] = ((b & 0b1111) << 4) | (c >> 2)
    if (offset < bytes.length) bytes[offset++] = ((c & 0b11) << 6) | d
  }
  return bytes
}

/** Valor de un carácter base64; `=`, fuera del relleno, y cualquier otro carácter son inválidos. */
function valueOf(character: string): number {
  const code = character.charCodeAt(0)
  const value = code < VALUES.length ? VALUES[code]! : -1
  if (value < 0) throw invalid(`base64 has an invalid character: ${character}`)
  return value
}

function invalid(reason: string): HarnessError {
  return new HarnessError(HarnessErrorCode.INVALID_INPUT, reason)
}
