/**
 * Validación del descriptor de publicación (M14.8, §7.2).
 *
 * El descriptor es un dato inerte: se valida al registrar y el loader nunca lo importa (I13). El
 * rango `harness` admite un subconjunto de semver —exacto, `>=`, `>`, `<=`, `<`, `=`, `^`, `~` y `*`,
 * separados por espacios—; no hay `||` ni pre-releases. Un rango inválido falla cerrado.
 */
import type { ProfileArtifactDescriptor } from "./contracts.ts"
import { HarnessError, HarnessErrorCode } from "./errors.ts"
import { HARNESS_VERSION } from "./version.ts"

type Version = readonly [number, number, number]

interface Bound {
  readonly version: Version
  readonly inclusive: boolean
}

interface Bounds {
  readonly lower?: Bound
  readonly upper?: Bound
}

const VERSION_TEXT = /^(\d+)\.(\d+)\.(\d+)$/
const CONTENT_HASH = /^[0-9a-f]{16}$/
const AUTHOR_VERSION = /^\S{1,64}$/

function parseVersion(text: string): Version | undefined {
  const match = VERSION_TEXT.exec(text.trim())
  if (match === null) return undefined
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

function compare(left: Version, right: Version): number {
  for (let index = 0; index < 3; index++) {
    const difference = left[index]! - right[index]!
    if (difference !== 0) return difference
  }
  return 0
}

function caretUpper([major, minor, patch]: Version): Version {
  if (major > 0) return [major + 1, 0, 0]
  if (minor > 0) return [0, minor + 1, 0]
  return [0, 0, patch + 1]
}

/** Interpreta el rango; `undefined` si la sintaxis no pertenece al subconjunto admitido. */
function parseRange(text: string): Bounds | undefined {
  const trimmed = text.trim()
  if (trimmed === "*") return {}
  if (trimmed === "") return undefined
  const terms = trimmed.split(/\s+/)
  const lowers: Bound[] = []
  const uppers: Bound[] = []
  const exact: Version[] = []

  for (const term of terms) {
    if (term === "*") {
      if (terms.length > 1) return undefined
      continue
    }
    const comparator = /^(>=|<=|>|<|=)?(\d+\.\d+\.\d+)$/.exec(term)
    if (comparator !== null) {
      const version = parseVersion(comparator[2]!)
      if (version === undefined) return undefined
      const operator = comparator[1] ?? "="
      if (operator === "=") exact.push(version)
      else if (operator === ">=") lowers.push({ version, inclusive: true })
      else if (operator === ">") lowers.push({ version, inclusive: false })
      else if (operator === "<=") uppers.push({ version, inclusive: true })
      else uppers.push({ version, inclusive: false })
      continue
    }
    const caret = /^\^(\d+\.\d+\.\d+)$/.exec(term)
    if (caret !== null) {
      const version = parseVersion(caret[1]!)
      if (version === undefined) return undefined
      lowers.push({ version, inclusive: true })
      uppers.push({ version: caretUpper(version), inclusive: false })
      continue
    }
    const tilde = /^~(\d+\.\d+\.\d+)$/.exec(term)
    if (tilde !== null) {
      const version = parseVersion(tilde[1]!)
      if (version === undefined) return undefined
      lowers.push({ version, inclusive: true })
      uppers.push({ version: [version[0], version[1] + 1, 0], inclusive: false })
      continue
    }
    return undefined
  }

  if (exact.length > 1 && exact.some((version) => compare(version, exact[0]!) !== 0)) {
    return undefined
  }
  if (exact.length > 0) {
    lowers.push({ version: exact[0]!, inclusive: true })
    uppers.push({ version: exact[0]!, inclusive: true })
  }

  const lower = lowers.reduce<Bound | undefined>((best, next) => {
    if (best === undefined) return next
    const order = compare(next.version, best.version)
    if (order > 0) return next
    if (order < 0) return best
    return { version: best.version, inclusive: best.inclusive && next.inclusive }
  }, undefined)
  const upper = uppers.reduce<Bound | undefined>((best, next) => {
    if (best === undefined) return next
    const order = compare(next.version, best.version)
    if (order < 0) return next
    if (order > 0) return best
    return { version: best.version, inclusive: best.inclusive && next.inclusive }
  }, undefined)
  return { ...(lower === undefined ? {} : { lower }), ...(upper === undefined ? {} : { upper }) }
}

/** ¿La sintaxis del rango pertenece al subconjunto admitido? */
export function isHarnessRange(range: string): boolean {
  return parseRange(range) !== undefined
}

/** ¿La versión satisface el rango? Un rango o una versión inválidos responden `false`. */
export function satisfiesHarnessRange(range: string, version: string): boolean {
  const bounds = parseRange(range)
  const parsed = parseVersion(version)
  if (bounds === undefined || parsed === undefined) return false
  if (bounds.lower !== undefined) {
    const order = compare(parsed, bounds.lower.version)
    if (order < 0 || (order === 0 && !bounds.lower.inclusive)) return false
  }
  if (bounds.upper !== undefined) {
    const order = compare(parsed, bounds.upper.version)
    if (order > 0 || (order === 0 && !bounds.upper.inclusive)) return false
  }
  return true
}

/**
 * Valida un descriptor contra el árbol que se está registrando (M14.8; D210, D223).
 *
 * El `id`, `treeHash` y, si se declara, `entryHash` deben coincidir con el árbol; `format` y `link`
 * tienen que ser los que el host monta hoy; el rango debe incluir la versión del núcleo. Lanza
 * `HarnessError` de entrada inválida antes de que el instalador escriba nada.
 */
export function assertProfileDescriptor(
  descriptor: ProfileArtifactDescriptor,
  id: string,
  treeHash: string,
  entryHash?: string,
  harnessVersion: string = HARNESS_VERSION,
): void {
  if (typeof descriptor !== "object" || descriptor === null) {
    throw invalid("the descriptor must be an object")
  }
  if (descriptor.id !== id) {
    throw invalid(`the descriptor id "${String(descriptor.id)}" does not match "${id}"`)
  }
  if (typeof descriptor.version !== "string" || !AUTHOR_VERSION.test(descriptor.version)) {
    throw invalid("the descriptor version must be a non-empty author version")
  }
  if (descriptor.format !== "source" && descriptor.format !== "bundle") {
    throw invalid('the descriptor format must be "source" or "bundle"')
  }
  if (descriptor.link !== "inline") {
    throw invalid('the descriptor link must be "inline": "resolved" is reserved by D223')
  }
  if (typeof descriptor.treeHash !== "string" || descriptor.treeHash !== treeHash) {
    throw invalid("the descriptor treeHash does not match the artifact tree")
  }
  if (descriptor.entryHash !== undefined) {
    if (typeof descriptor.entryHash !== "string" || !CONTENT_HASH.test(descriptor.entryHash)) {
      throw invalid("the descriptor entryHash must be a content hash")
    }
    if (entryHash !== undefined && descriptor.entryHash !== entryHash) {
      throw invalid("the descriptor entryHash does not match mod.js")
    }
  }
  if (typeof descriptor.harness !== "string" || !isHarnessRange(descriptor.harness)) {
    throw invalid(`invalid harness range: "${String(descriptor.harness)}"`)
  }
  if (!satisfiesHarnessRange(descriptor.harness, harnessVersion)) {
    throw invalid(
      `the descriptor requires harness "${descriptor.harness}"; this harness is ${harnessVersion}`,
    )
  }
  if (descriptor.sourceHash !== undefined) {
    if (typeof descriptor.sourceHash !== "string" || !CONTENT_HASH.test(descriptor.sourceHash)) {
      throw invalid("the descriptor sourceHash must be a content hash")
    }
  }
  if (descriptor.builtWith !== undefined) {
    if (typeof descriptor.builtWith !== "string" || descriptor.builtWith.trim() === "") {
      throw invalid("the descriptor builtWith must be a non-empty string")
    }
  }
  const provenance = descriptor.provenance
  if (typeof provenance !== "object" || provenance === null) {
    throw invalid("the descriptor provenance is required")
  }
  if (provenance.kind !== "authored" && provenance.kind !== "built") {
    throw invalid("the descriptor provenance kind must be authored or built")
  }
  if (descriptor.format === "source") {
    if (provenance.kind !== "authored") {
      throw invalid("a source descriptor requires authored provenance")
    }
    return
  }
  if (typeof descriptor.builtWith !== "string" || descriptor.builtWith.trim() === "") {
    throw invalid("a bundle descriptor requires builtWith")
  }
  if (provenance.kind !== "built") {
    throw invalid("a bundle descriptor requires built provenance")
  }
  if (
    !Array.isArray(provenance.inputs) ||
    provenance.inputs.some((input) => typeof input !== "string" || input.length === 0)
  ) {
    throw invalid("the descriptor provenance inputs must be non-empty strings")
  }
}

function invalid(message: string): HarnessError {
  return new HarnessError(HarnessErrorCode.INVALID_INPUT, message)
}
