/**
 * El árbol de un artefacto: archivos, validación y hash canónico (D210).
 *
 * Desde D210 un nodo del grafo no es un módulo: es un **árbol** de archivos con una raíz que lo
 * identifica. La raíz es el SHA-256 del manifiesto canónico —la lista de rutas con el hash de
 * contenido de cada archivo—, no de la concatenación: el orden de los archivos no cambia la
 * identidad y dos artefactos que comparten un archivo comparten su hash de archivo.
 *
 * El árbol es **dato inerte**: se valida aquí y no se importa ni se ejecuta. Las rutas son relativas
 * y usan `/` en el árbol; el store las traduce al separador del host. Una ruta con `..`, una ruta
 * absoluta o dos rutas que colisionan al pasar a minúsculas se rechazan: el árbol tiene que
 * materializarse igual en los tres runtimes y no puede escapar del directorio del objeto.
 *
 * El hash es de 16 hex (los primeros 8 bytes de SHA-256), el mismo ancho que la identidad que el
 * store ya usaba; la raíz del árbol cambia de contenido, no de forma (D210, A2).
 *
 * Los archivos son texto UTF-8. Un árbol binario, un `.wasm` y un asset con bytes arbitrarios
 * quedan para el nodo `wasm` de P28; el `format: "tree"` sin entrada de módulo se reserva para
 * entonces. Un árbol sin `mod.js` es válido como dato, pero no es montable y el host lo reporta.
 */
import { HarnessError, HarnessErrorCode } from "../errors.ts"
import { canonicalJson } from "./approval-audit.ts"
import { contentVersion } from "./extension-source.ts"

/** Archivo del árbol: ruta relativa con `/` y contenido de texto. */
export interface ArtifactFile {
  readonly path: string
  readonly content: string
}

/** Árbol de un artefacto, con los archivos ordenados por ruta. */
export interface ArtifactTree {
  readonly files: readonly ArtifactFile[]
}

/** Archivo que el loader importa: el módulo de entrada del nodo. */
export const ARTIFACT_ENTRY = "mod.js"

/** Tope de archivos de un árbol. */
export const ARTIFACT_MAX_FILES = 64

/** Tope de bytes de un archivo del árbol. */
export const ARTIFACT_MAX_FILE_BYTES = 256 * 1024

/** Tope de bytes del árbol completo. */
export const ARTIFACT_MAX_TREE_BYTES = 4 * 1024 * 1024

/** Tope de caracteres de una ruta. */
export const ARTIFACT_MAX_PATH_LENGTH = 200

const PATH_SEGMENT = /^[A-Za-z0-9._-]+$/
const UTF8 = new TextEncoder()

/**
 * Valida un árbol y lo devuelve canónico: archivos ordenados por ruta.
 *
 * Lanza `HarnessError` de entrada inválida con el archivo y el motivo. No calcula el hash —eso es
 * asíncrono— ni toca disco: es la misma validación para el manifiesto, el store y el montaje.
 */
export function readArtifactTree(value: unknown): ArtifactTree {
  if (!isRecord(value)) {
    throw invalid("an artifact tree must be an object with a files array")
  }
  rejectUnknownKeys(value, ["files"], "artifact tree")
  const files = value.files
  if (!Array.isArray(files)) {
    throw invalid("an artifact tree must have a files array")
  }
  if (files.length === 0) throw invalid("an artifact tree must contain at least one file")
  if (files.length > ARTIFACT_MAX_FILES) {
    throw invalid(`an artifact tree cannot contain more than ${ARTIFACT_MAX_FILES} files`)
  }
  const seen = new Set<string>()
  const folded = new Set<string>()
  const read: ArtifactFile[] = []
  let total = 0
  for (const [index, entry] of files.entries()) {
    const where = `files[${index}]`
    if (!isRecord(entry)) throw invalid(`${where} must be an object with path and content`)
    rejectUnknownKeys(entry, ["path", "content"], where)
    const path = readArtifactPath(entry.path, `${where}.path`)
    const key = path.toLowerCase()
    if (seen.has(path)) throw invalid(`${where}.path repeats "${path}"`)
    // Dos rutas que solo difieren en mayúsculas son el mismo archivo en Windows y otro en POSIX:
    // un árbol no puede depender del host donde se materializa.
    if (folded.has(key)) {
      throw invalid(`${where}.path "${path}" collides with another file on a case-insensitive host`)
    }
    seen.add(path)
    folded.add(key)
    const content = readArtifactContent(entry.content, `${where}.content`)
    total += UTF8.encode(content).length
    if (total > ARTIFACT_MAX_TREE_BYTES) {
      throw invalid(`an artifact tree cannot exceed ${ARTIFACT_MAX_TREE_BYTES} bytes`)
    }
    read.push(Object.freeze({ path, content }))
  }
  read.sort((left, right) => comparePaths(left.path, right.path))
  return Object.freeze({ files: Object.freeze(read) })
}

/** El módulo de entrada del árbol, si lo tiene. */
export function artifactEntry(tree: ArtifactTree): ArtifactFile | undefined {
  return tree.files.find((file) => file.path === ARTIFACT_ENTRY)
}

/**
 * Contenido de un archivo por su clave.
 *
 * Es la lectura que publica `ctx.artifact(key)`: la clave es la ruta relativa del árbol, nunca una
 * ruta del host. `undefined` significa que la clave no existe; el envoltorio la convierte en un
 * error con la clave y sin el home.
 */
export function readArtifactFile(tree: ArtifactTree, key: string): string | undefined {
  return tree.files.find((file) => file.path === key)?.content
}

/** Manifiesto canónico del árbol: rutas ordenadas con el hash de contenido de cada archivo. */
export interface ArtifactFileRecord {
  readonly path: string
  /** Hash de contenido del archivo (16 hex). */
  readonly hash: string
}

/** Registros del árbol, ordenados por ruta: la entrada de la huella y del descriptor. */
export async function artifactTreeRecords(
  tree: ArtifactTree,
): Promise<readonly ArtifactFileRecord[]> {
  const records: ArtifactFileRecord[] = []
  for (const file of tree.files) {
    records.push({ path: file.path, hash: await contentVersion(file.content) })
  }
  return records.sort((left, right) => comparePaths(left.path, right.path))
}

/**
 * Raíz del árbol: SHA-256 del manifiesto canónico `{ v: 1, files: [{ path, hash }] }`.
 *
 * Es la identidad `id@hash` que se aprueba. Depende del contenido y de las rutas, no del orden de
 * los archivos ni del host. Dos árboles con los mismos archivos y rutas tienen la misma raíz.
 */
export async function artifactTreeHash(tree: ArtifactTree): Promise<string> {
  const files = await artifactTreeRecords(tree)
  const canonical = canonicalJson({ v: 1, files })
  if (canonical === undefined) throw new TypeError("the artifact tree is not representable as JSON")
  return await contentVersion(canonical)
}

/** Bytes del árbol, para los topes y la tarjeta. */
export function artifactTreeBytes(tree: ArtifactTree): number {
  return tree.files.reduce((total, file) => total + UTF8.encode(file.content).length, 0)
}

/** Ruta relativa del árbol: segmentos seguros, sin `.`/`..` y sin separadores del host. */
function readArtifactPath(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw invalid(`${field} must be a non-empty relative path`)
  }
  if (value.length > ARTIFACT_MAX_PATH_LENGTH) {
    throw invalid(`${field} cannot exceed ${ARTIFACT_MAX_PATH_LENGTH} characters`)
  }
  if (value.includes("\u0000") || value.includes("\\")) {
    throw invalid(`${field} must use "/" and cannot contain NUL`)
  }
  if (value.startsWith("/")) {
    throw invalid(`${field} must be relative, not absolute: "${value}"`)
  }
  for (const segment of value.split("/")) {
    if (segment.length === 0) {
      throw invalid(`${field} cannot contain an empty segment: "${value}"`)
    }
    if (segment === "." || segment === "..") {
      throw invalid(`${field} cannot contain "." or "..": "${value}"`)
    }
    if (!PATH_SEGMENT.test(segment)) {
      throw invalid(
        `${field} contains an invalid segment: "${segment}" (letters, digits, ".", "_" and "-")`,
      )
    }
  }
  return value
}

/** Contenido de texto: UTF-8 bien formado, sin NUL y dentro del tope por archivo. */
function readArtifactContent(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw invalid(`${field} must be a string with the file text`)
  }
  if (value.includes("\u0000")) throw invalid(`${field} cannot contain NUL characters`)
  if (!isWellFormed(value)) throw invalid(`${field} must be well-formed Unicode`)
  const bytes = UTF8.encode(value).length
  if (bytes > ARTIFACT_MAX_FILE_BYTES) {
    throw invalid(`${field} cannot exceed ${ARTIFACT_MAX_FILE_BYTES} bytes (got ${bytes})`)
  }
  return value
}

/** `String#isWellFormed` existe en Deno, Node 20+ y Bun; el respaldo cubre el hueco. */
function isWellFormed(value: string): boolean {
  const candidate = value as string & { isWellFormed?: () => boolean }
  if (typeof candidate.isWellFormed === "function") return candidate.isWellFormed()
  return !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(value)
}

/** Comparación por unidades de código: el orden no puede depender del locale del host. */
function comparePaths(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function rejectUnknownKeys(
  record: Record<string, unknown>,
  allowed: readonly string[],
  field: string,
): void {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) throw invalid(`${field} does not accept "${key}"`)
  }
}

function invalid(message: string): HarnessError {
  return new HarnessError(HarnessErrorCode.INVALID_INPUT, message)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
