/**
 * Validación de portabilidad del código de un artefacto de extensión (D112).
 *
 * No es una barrera de seguridad: un componente corre in-process y siempre puede alcanzar globals
 * por vías que un escaneo de texto no ve. Es un lint que evita que lo generado dependa de un host o
 * de un paquete, porque el artefacto tiene que cargar igual en Deno, Node y Bun (D109). La barrera
 * real es la aprobación (D111); el aislamiento de ejecución queda para una fase posterior.
 *
 * Se validan también la identidad y la forma del input, para que la instalación de perfil y el
 * despliegue compartan una sola definición de lo que es una entrada aceptable.
 */
import type { CreateComponentInput, ExtensionMount } from "../contracts.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"

/** Tope del módulo generado: un componente pequeño, no un paquete. */
export const EXTENSION_SOURCE_MAX_BYTES = 64 * 1024
/** Tope de dependencies declaradas en `inject` y `provide`. */
export const EXTENSION_MAX_KEYS = 16

const ID = /^[a-z][a-z0-9_-]{0,63}$/
const VERSION = /^[0-9a-f]{12,64}$/
const KEY = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/
const PURPOSE_MAX_LENGTH = 200

const UTF8 = new TextEncoder()

/**
 * Globals y formas de importación que el artefacto no puede usar.
 *
 * El escaneo se hace sobre el código con comentarios y contenidos de cadena enmascarados, así que
 * una descripción que mencione «fetch» no rechaza el componente. Las expresiones de una plantilla
 * también quedan enmascaradas: es un lint, no un parser.
 */
const FORBIDDEN: readonly (readonly [RegExp, string])[] = [
  [/(?<![.\w$])import\s*\(/, "dynamic import()"],
  [/(?<![.\w$])import\s*[\w{*]/, "import"],
  [/(?<![.\w$])import\s*["'`]/, "import"],
  [/\bexport\s*(?:\*|\{[^}]*\})\s*from\s*["'`]/, "re-export"],
  [/(?<![.\w$])Deno\b/, "Deno"],
  [/(?<![.\w$])Bun\b/, "Bun"],
  [/(?<![.\w$])process\b/, "process"],
  [/(?<![.\w$])require\s*\(/, "require"],
  [/\bnode\s*:/, "node builtin specifier"],
  [/\bbun\s*:/, "bun builtin specifier"],
  [/\bcloudflare\s*:/, "cloudflare builtin specifier"],
  [/(?<![.\w$])eval\s*\(/, "eval"],
  [/\bnew\s+Function\b/, "new Function"],
  [/(?<![.\w$])fetch\s*\(/, "fetch"],
  // Cierra el rodeo obvio a `fetch`, `Deno` y `process`: lo generado usa solo lo que inyecta.
  [/(?<![.\w$])globalThis\b/, "globalThis"],
  // Globals de navegador y worker: el bundle tiene que cargar igual en un runtime sin DOM (D160).
  [/(?<![.\w$])document\b/, "document"],
  [/(?<![.\w$])window\b/, "window"],
  [/(?<![.\w$])localStorage\b/, "localStorage"],
  [/(?<![.\w$])indexedDB\b/, "indexedDB"],
  // Hasta que exista un contrato para sockets, un `WebSocket` directo salta la allowlist de `web`.
  [/(?<![.\w$])WebSocket\b/, "WebSocket"],
]

/**
 * Lee y valida el manifiesto de instalación de un artefacto.
 *
 * Lanza `HarnessError` con código estable; el mensaje dice qué regla falló para que el modelo pueda
 * corregir la llamada sin adivinar.
 */
export function readCreateInput(input: unknown): CreateComponentInput {
  if (!isRecord(input)) {
    throw invalid("expected an object with id, purpose, inject, provide and source")
  }
  const id = readId(input.id)
  const purpose = readPurpose(input.purpose)
  const inject = readKeys(input.inject, "inject")
  const provide = readKeys(input.provide, "provide")
  for (const key of inject) {
    if (provide.includes(key)) {
      throw invalid(`inject and provide cannot share the key "${key}"`)
    }
  }
  const source = readSource(input.source)
  const violations = checkSource(source)
  if (violations.length > 0) {
    throw invalid(`source is not portable: ${violations.join("; ")}`)
  }
  const mount = readMount(input.mount)
  return {
    id,
    purpose,
    inject,
    provide,
    source,
    ...(mount === undefined ? {} : { mount }),
  }
}

/**
 * Dónde corre la fiber (M19, D182): `session` por defecto, `profile` para la superficie.
 *
 * Se lee en los dos caminos —la instalación de perfil y el manifiesto de despliegue— para que una
 * entrada aceptada por uno no sea rechazada por el otro.
 */
export function readMount(value: unknown): ExtensionMount | undefined {
  if (value === undefined) return undefined
  if (value !== "session" && value !== "profile") {
    throw invalid('mount must be "session" or "profile"')
  }
  return value
}

/** Identidad de un componente generado: minúsculas, sin rutas ni separadores. */
export function readId(value: unknown): string {
  if (typeof value !== "string" || !ID.test(value)) {
    throw invalid(
      "id must match ^[a-z][a-z0-9_-]{0,63}$ (lowercase letters, digits, _ and -)",
    )
  }
  return value
}

/** Valida una versión de artefacto: el hash corto con que se versiona el módulo. */
export function isVersion(value: unknown): value is string {
  return typeof value === "string" && VERSION.test(value)
}

/** Cuerpo de un mensaje de error de validación. */
export function readPurpose(value: unknown): string {
  if (typeof value !== "string") throw invalid("purpose must be a string")
  const purpose = value.trim()
  if (purpose.length === 0) throw invalid("purpose cannot be empty")
  if (purpose.length > PURPOSE_MAX_LENGTH) {
    throw invalid(`purpose cannot exceed ${PURPOSE_MAX_LENGTH} characters`)
  }
  return purpose
}

/** Lista de keys de dependencia, sin duplicados y con tope. */
function readKeys(value: unknown, field: "inject" | "provide"): readonly string[] {
  if (!Array.isArray(value)) throw invalid(`${field} must be an array of service keys`)
  if (value.length > EXTENSION_MAX_KEYS) {
    throw invalid(`${field} cannot declare more than ${EXTENSION_MAX_KEYS} keys`)
  }
  const keys: string[] = []
  for (const key of value) {
    if (typeof key !== "string" || !KEY.test(key)) {
      throw invalid(`${field} contains an invalid service key: ${JSON.stringify(key)}`)
    }
    if (keys.includes(key)) throw invalid(`${field} contains the duplicate key "${key}"`)
    keys.push(key)
  }
  return keys
}

/** Módulo único, UTF-8, sin NUL y dentro del tope. */
export function readSource(value: unknown, maxBytes = EXTENSION_SOURCE_MAX_BYTES): string {
  if (typeof value !== "string") throw invalid("source must be a string with a JavaScript module")
  if (value.includes("\u0000")) throw invalid("source cannot contain NUL characters")
  if (!isWellFormed(value)) throw invalid("source must be well-formed Unicode")
  const bytes = UTF8.encode(value).length
  if (bytes > maxBytes) {
    throw invalid(`source cannot exceed ${maxBytes} bytes (got ${bytes})`)
  }
  return value
}

/** `String#isWellFormed` existe en Deno, Node 20+ y Bun; el respaldo cubre el hueco. */
function isWellFormed(value: string): boolean {
  const candidate = value as string & { isWellFormed?: () => boolean }
  if (typeof candidate.isWellFormed === "function") return candidate.isWellFormed()
  return !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(value)
}

/**
 * Devuelve las violaciones de portabilidad del módulo.
 *
 * El artefacto del MVP es JavaScript ESM, así que ningún `import` es legítimo: las dependencias se
 * declaran en `inject` y llegan por el `ctx`. Una re-exportación también importaría un módulo, por
 * eso se rechaza.
 */
export function checkSource(source: string): readonly string[] {
  const code = maskNonCode(source)
  const violations = new Set<string>()
  for (const [pattern, label] of FORBIDDEN) {
    if (pattern.test(code)) violations.add(label)
  }
  return [...violations]
}

/**
 * enmascara comentarios y contenidos de cadena.
 *
 * Las comillas se conservan para que un `from "…"` siga siendo detectable como re-exportación. Los
 * literales de plantilla se enmascaran enteros, incluidas sus interpolaciones: el lint no pretende
 * analizar el lenguaje, solo evitar dependencias accidentales del host.
 */
export function maskNonCode(source: string): string {
  let masked = ""
  let index = 0
  while (index < source.length) {
    const char = source[index]
    if (char === "/" && source[index + 1] === "/") {
      while (index < source.length && source[index] !== "\n") index++
      masked += "\n"
      continue
    }
    if (char === "/" && source[index + 1] === "*") {
      index += 2
      while (index < source.length && !(source[index] === "*" && source[index + 1] === "/")) {
        if (source[index] === "\n") masked += "\n"
        index++
      }
      index += 2
      continue
    }
    if (char === '"' || char === "'" || char === "`") {
      const quote = char
      masked += quote
      index++
      while (index < source.length) {
        const inner = source[index]
        if (inner === "\\") {
          index += 2
          continue
        }
        if (inner === quote) {
          masked += quote
          index++
          break
        }
        // Una cadena sin cerrar: el import fallará con un error de sintaxis, que también se reporta.
        if (inner === "\n" && quote !== "`") break
        index++
      }
      continue
    }
    masked += char
    index++
  }
  return masked
}

/**
 * Hash de contenido con el que se versiona una instalación (D113).
 *
 * Son los primeros 8 bytes de SHA-256 en hexadecimal: suficiente para separar versiones y estable
 * entre los tres runtimes, que ofrecen Web Crypto.
 */
export async function contentVersion(source: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", UTF8.encode(source))
  const bytes = new Uint8Array(digest).subarray(0, 8)
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}

function invalid(message: string): HarnessError {
  return new HarnessError(HarnessErrorCode.INVALID_INPUT, message)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
