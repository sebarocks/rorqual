/**
 * Validación de portabilidad del código que el agente genera (D112).
 *
 * No es una barrera de seguridad: un componente corre in-process y siempre puede alcanzar globals
 * por vías que un escaneo de texto no ve. Es un lint que evita que lo generado dependa de un host o
 * de un paquete, porque el artefacto tiene que cargar igual en Deno, Node y Bun (D109). La barrera
 * real es la aprobación (D111); el aislamiento de ejecución queda para una fase posterior.
 *
 * Se validan también la identidad y la forma del input, para que la tool y el servicio compartan una
 * sola definición de lo que es una entrada aceptable.
 */
import type {
  CreateComponentInput,
  ExtensionIntent,
  ExtensionScope,
  ExtensionStoreFactory,
} from "../contracts.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"
import { canonicalJson } from "./approval-audit.ts"

/** Tope del módulo generado: un componente pequeño, no un paquete. */
export const EXTENSION_SOURCE_MAX_BYTES = 64 * 1024
/** Tope de dependencies declaradas en `inject` y `provide`. */
export const EXTENSION_MAX_KEYS = 16
/** Tope de extensiones vivas por sesión (mitigación del riesgo de caché creciente). */
export const EXTENSION_MAX_PER_SESSION = 16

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
]

/**
 * Lee y valida la entrada de `create_component`.
 *
 * Lanza `HarnessError` con código estable; el mensaje dice qué regla falló para que el modelo pueda
 * corregir la llamada sin adivinar.
 */
export function readCreateInput(input: unknown): CreateComponentInput {
  if (!isRecord(input)) {
    throw invalid("create_component expects an object with id, purpose, inject, provide and source")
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
  return { id, purpose, inject, provide, source }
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
function readPurpose(value: unknown): string {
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
function readSource(value: unknown): string {
  if (typeof value !== "string") throw invalid("source must be a string with a JavaScript module")
  if (value.includes("\u0000")) throw invalid("source cannot contain NUL characters")
  if (!isWellFormed(value)) throw invalid("source must be well-formed Unicode")
  const bytes = UTF8.encode(value).length
  if (bytes > EXTENSION_SOURCE_MAX_BYTES) {
    throw invalid(`source cannot exceed ${EXTENSION_SOURCE_MAX_BYTES} bytes (got ${bytes})`)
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
function maskNonCode(source: string): string {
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

/** Entrada efectiva de un índice de perfil que entra en la generación (modelo §8, I5). */
/**
 * Verifica que el conjunto archivado de una generación produce el mismo hash (M14.11).
 *
 * No monta nada: es la primitiva de auditoría. Un archivo ausente o un conjunto alterado se
 * reportan cerrados.
 */
export async function verifyGeneration(
  store: ExtensionStoreFactory,
  profile: string,
  generation: string,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }> {
  const snapshot = await store.readGenerationEntries(profile, generation)
  if (snapshot === undefined) {
    return { ok: false, reason: `no archived entries for generation ${generation}` }
  }
  const computed = await extensionGeneration(snapshot.declaration, snapshot.entries)
  if (computed !== generation) {
    return { ok: false, reason: `the archived set hashes to ${computed}, not ${generation}` }
  }
  return { ok: true }
}

export interface ExtensionGenerationEntry {
  readonly id: string
  readonly version: string
  readonly scope: ExtensionScope
  readonly intent: ExtensionIntent
}

/**
 * Identidad de una generación de artefactos de perfil (I5, M14.4).
 *
 * `generation = H(declaración canónica ‖ descriptores ‖ entradas del índice, en orden)`. Hoy no hay
 * descriptores: `declaration` es el digest canónico del perfil (D142) y `entries` es la lista
 * efectiva de `install` del perfil, en orden de índice. Se canonicaliza con la misma regla que la
 * auditoría (D121), así que el orden de las claves no cambia el hash y el de las entradas sí.
 */
export async function extensionGeneration(
  declaration: string,
  entries: readonly ExtensionGenerationEntry[],
): Promise<string> {
  // La identidad hashea solo los cuatro campos que deciden qué se monta. Cualquier metadata de
  // lectura —el `purpose` del snapshot, por ejemplo— queda fuera: editar una etiqueta no puede
  // cambiar la generación ni forzar una recarga (I5, M14.12).
  const normalized = entries.map(({ id, version, scope, intent }) => ({
    id,
    version,
    scope,
    intent: { inject: [...intent.inject], provide: [...intent.provide] },
  }))
  const canonical = canonicalJson({ v: 1, declaration, entries: normalized })
  if (canonical === undefined) {
    throw new TypeError("the generation input is not JSON serializable")
  }
  const digest = await crypto.subtle.digest("SHA-256", UTF8.encode(canonical))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}

/** Recorta el source para el detalle del approval, sin partir un carácter multibyte. */
export function previewSource(source: string, maxBytes: number): string {
  const bytes = UTF8.encode(source)
  if (bytes.length <= maxBytes) return source
  return `${new TextDecoder().decode(bytes.subarray(0, maxBytes))}\n…`
}

function invalid(message: string): HarnessError {
  return new HarnessError(HarnessErrorCode.INVALID_INPUT, message)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
