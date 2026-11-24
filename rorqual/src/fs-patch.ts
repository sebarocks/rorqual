/**
 * Parser y aplicación del patch de Codex (D255).
 *
 * Es puro: no toca host, sesión ni backend. `parsePatch` traduce el texto a hunks y `applyUpdate`
 * calcula el contenido nuevo de un archivo. El servicio es quien resuelve rutas, pide la intención,
 * autoriza una sola vez y escribe.
 *
 * La gramática es la de Codex —`*** Begin Patch`/`*** End Patch`, `Add File`, `Delete File`,
 * `Update File`, `*** Move to:`, `@@` y `*** End of File`—, con el parser tolerante a espacios y al
 * heredoc que envuelve algunos modelos. Se rechaza `*** Environment ID:`: Rorqual no tiene turnos
 * multi-entorno (D255).
 *
 * Donde Rorqual es más estricto: el bloque buscado debe coincidir **una sola vez** en el nivel que
 * acierta de la escalera (exacto, sin espacios finales, sin espacios a ambos lados). Si aparece en
 * dos sitios, es `invalid_input` con el remedio de dar más contexto, en vez de tocar el bloque
 * equivocado. Un acierto no exacto se informa con `fuzzy`.
 *
 * Los finales de línea se conservan: las líneas de contexto mantienen su final original y las
 * insertadas usan el primero que aparece en el archivo (Codex hace lo mismo, y así un archivo CRLF
 * sigue siendo CRLF). Como Codex, una actualización garantiza un salto final en la última línea.
 */
import { HarnessError, HarnessErrorCode } from "./errors.ts"

const BEGIN_MARKER = "*** Begin Patch"
const END_MARKER = "*** End Patch"
const ADD_MARKER = "*** Add File:"
const DELETE_MARKER = "*** Delete File:"
const UPDATE_MARKER = "*** Update File:"
const MOVE_MARKER = "*** Move to:"
const EOF_MARKER = "*** End of File"
const CONTEXT_MARKER = "@@"
const ENVIRONMENT_MARKER = "*** Environment ID:"

/** Una línea del cuerpo de un hunk, con su prefijo ya interpretado. */
export interface PatchLine {
  readonly kind: "context" | "add" | "remove"
  readonly text: string
}

/** Un bloque de un `Update File`: un ancla opcional, líneas y si ancla el final del archivo. */
export interface PatchChunk {
  /** Texto de `@@ …`, sin las dos arrobas; ausente en un `@@` vacío. */
  readonly anchor?: string
  readonly eof: boolean
  readonly lines: readonly PatchLine[]
}

/** Operación de un archivo del patch. */
export type PatchFile =
  | { readonly operation: "add"; readonly path: string; readonly content: string }
  | { readonly operation: "delete"; readonly path: string }
  | {
    readonly operation: "update"
    readonly path: string
    readonly moveTo?: string
    readonly chunks: readonly PatchChunk[]
  }

/** Patch ya parseado; el servicio lo pre-valida antes de escribir nada. */
export interface Patch {
  readonly files: readonly PatchFile[]
}

/** Resultado de aplicar los hunks de un archivo. */
export interface PatchApplication {
  readonly content: string
  readonly additions: number
  readonly deletions: number
  readonly hunks: number
  /** `true` si algún hunk se encontró con la escalera difusa. */
  readonly fuzzy: boolean
}

/**
 * Parsea el texto de un patch.
 *
 * Falla cerrado: cualquier cabecera desconocida, línea fuera de sitio o hunk vacío es
 * `invalid_input`, y nunca se devuelve un patch parcial.
 */
export function parsePatch(text: string): Patch {
  if (typeof text !== "string") {
    throw new TypeError("apply_patch requires the patch as a string")
  }
  const normalized = stripHeredoc(text.replace(/\r\n?/g, "\n").trim())
  const lines = normalized.split("\n")
  if (lines[0]?.trim() !== BEGIN_MARKER) {
    throw invalid(`The first line of the patch must be '${BEGIN_MARKER}'`)
  }
  if (lines.at(-1)?.trim() !== END_MARKER) {
    throw invalid(`The last line of the patch must be '${END_MARKER}'`)
  }

  const files: PatchFile[] = []
  let index = 1
  const last = lines.length - 1
  while (index < last) {
    const line = lines[index]!
    const trimmed = line.trim()
    if (trimmed === "") {
      index++
      continue
    }
    if (trimmed.startsWith(ENVIRONMENT_MARKER)) {
      throw invalid("*** Environment ID: is not supported; a patch applies to this session only")
    }
    if (trimmed.startsWith(ADD_MARKER)) {
      const parsed = parseAdd(lines, index, last)
      files.push(parsed.file)
      index = parsed.next
      continue
    }
    if (trimmed.startsWith(DELETE_MARKER)) {
      files.push({ operation: "delete", path: readPath(line, DELETE_MARKER) })
      index++
      continue
    }
    if (trimmed.startsWith(UPDATE_MARKER)) {
      const parsed = parseUpdate(lines, index, last)
      files.push(parsed.file)
      index = parsed.next
      continue
    }
    throw invalid(
      `'${trimmed}' is not a valid hunk header. Valid headers: '*** Add File: path', ` +
        `'*** Update File: path' and '*** Delete File: path'`,
    )
  }
  if (files.length === 0) throw invalid("The patch does not contain any hunks")
  return { files }
}

/**
 * Aplica los hunks de un `Update File` sobre el texto actual.
 *
 * Los hunks se resuelven en orden, de forma monótona: cada uno busca desde donde terminó el
 * anterior. Un `@@` mueve el cursor a su ancla antes de buscar. `*** End of File` restringe la
 * búsqueda al final del archivo.
 */
export function applyUpdate(
  path: string,
  text: string,
  chunks: readonly PatchChunk[],
): PatchApplication {
  const source = parseSource(text)
  const sourceTexts = source.lines.map((line) => line.text)
  const replacements: Replacement[] = []
  let lineIndex = 0
  let fuzzy = false
  let additions = 0
  let deletions = 0

  for (const chunk of chunks) {
    const sides = sidesOf(chunk)
    const addLines = sides.lines.filter((line) => line.kind === "add").length
    const removeLines = sides.lines.filter((line) => line.kind === "remove").length
    additions += addLines
    deletions += removeLines

    if (sides.oldLines.length === 0) {
      // Como Codex: un bloque solo de adiciones se aplica al final del archivo.
      replacements.push({
        start: source.lines.length,
        oldLength: 0,
        segment: sides.newLines.map((line) => ({ text: line, ending: source.preferred })),
      })
      continue
    }

    if (sides.anchor !== undefined) {
      const anchor = findFirst(sourceTexts, [sides.anchor], lineIndex)
      if (anchor === undefined) {
        throw invalid(
          `Failed to find the context '${sides.anchor}' in ${path}. Read the file and retry with ` +
            "the current content.",
        )
      }
      lineIndex = anchor + 1
    }

    let pattern = sides.oldLines
    let next = sides.newLines
    let match = findUnique(sourceTexts, pattern, lineIndex, chunk.eof, path)
    if (match === undefined && pattern.at(-1) === "") {
      // El último elemento vacío representa el salto final del archivo: se reintenta sin él.
      pattern = pattern.slice(0, -1)
      if (next.at(-1) === "") next = next.slice(0, -1)
      match = findUnique(sourceTexts, pattern, lineIndex, chunk.eof, path)
    }
    if (match === undefined) {
      throw invalid(
        `Failed to find the expected lines in ${path}. The file may have changed; read it and ` +
          "retry with more context.",
      )
    }
    if (match.fuzzy) fuzzy = true
    lineIndex = match.index + pattern.length

    // Las líneas de contexto conservan el texto y el final originales; las añadidas usan el final
    // preferido del archivo.
    const contextIndex = new Map<number, number>()
    let oldIndex = 0
    let newIndex = 0
    for (const line of sides.lines) {
      if (line.kind === "remove") oldIndex++
      else if (line.kind === "add") newIndex++
      else {
        contextIndex.set(newIndex, oldIndex)
        oldIndex++
        newIndex++
      }
    }
    const segment: SourceLine[] = []
    for (let position = 0; position < next.length; position++) {
      const originalIndex = contextIndex.get(position)
      // Un índice fuera del patrón viene del reintento sin la línea vacía final: se inserta la
      // línea del parche, que representa el salto de línea, no una línea del archivo.
      const original = originalIndex === undefined || originalIndex >= pattern.length
        ? undefined
        : source.lines[match.index + originalIndex]
      segment.push(
        original === undefined
          ? { text: next[position]!, ending: source.preferred }
          : { text: original.text, ending: original.ending },
      )
    }
    replacements.push({ start: match.index, oldLength: pattern.length, segment })
  }

  const ordered = [...replacements].sort((left, right) => left.start - right.start)
  const output: SourceLine[] = []
  let cursor = 0
  for (const replacement of ordered) {
    if (replacement.start < cursor) {
      throw invalid(`The hunks for ${path} overlap; they must be in file order`)
    }
    for (const line of source.lines.slice(cursor, replacement.start)) {
      output.push({ text: line.text, ending: line.ending })
    }
    output.push(...replacement.segment)
    cursor = replacement.start + replacement.oldLength
  }
  for (const line of source.lines.slice(cursor)) {
    output.push({ text: line.text, ending: line.ending })
  }
  // Codex garantiza un salto final: una línea sin él lo recibe al pasar por un patch.
  for (const line of output) line.ending ??= source.preferred

  return {
    content: output.map((line) => `${line.text}${line.ending ?? ""}`).join(""),
    additions,
    deletions,
    hunks: chunks.length,
    fuzzy,
  }
}

// --- parser -----------------------------------------------------------------

interface Parsed<T> {
  readonly file: T
  readonly next: number
}

function parseAdd(
  lines: readonly string[],
  index: number,
  last: number,
): Parsed<PatchFile> {
  const path = readPath(lines[index]!, ADD_MARKER)
  const content: string[] = []
  let cursor = index + 1
  while (cursor < last && !isHunkHeader(lines[cursor]!)) {
    const line = lines[cursor]!
    if (!line.startsWith("+")) {
      throw invalid(`Add File lines must start with '+', got: '${line}'`)
    }
    content.push(line.slice(1))
    cursor++
  }
  if (content.length === 0) throw invalid(`Add File for '${path}' has no content`)
  return {
    file: { operation: "add", path, content: `${content.join("\n")}\n` },
    next: cursor,
  }
}

function parseUpdate(
  lines: readonly string[],
  index: number,
  last: number,
): Parsed<PatchFile> {
  const path = readPath(lines[index]!, UPDATE_MARKER)
  let cursor = index + 1
  let moveTo: string | undefined
  if (cursor < last && lines[cursor]!.trim().startsWith(MOVE_MARKER)) {
    moveTo = readPath(lines[cursor]!, MOVE_MARKER)
    cursor++
  }

  const chunks: PatchChunk[] = []
  let pending: { anchor?: string; eof: boolean; lines: PatchLine[] } | undefined
  const flush = (): void => {
    if (pending === undefined) return
    if (pending.lines.length === 0) {
      throw invalid(`Update hunk for '${path}' does not contain any lines`)
    }
    chunks.push({
      ...(pending.anchor === undefined ? {} : { anchor: pending.anchor }),
      eof: pending.eof,
      lines: pending.lines,
    })
    pending = undefined
  }

  while (cursor < last && !isHunkHeader(lines[cursor]!)) {
    const line = lines[cursor]!
    const trimmed = line.trim()

    if (trimmed.startsWith(CONTEXT_MARKER)) {
      flush()
      pending = {
        ...(trimmed === CONTEXT_MARKER
          ? {}
          : { anchor: trimmed.slice(CONTEXT_MARKER.length).trim() }),
        eof: false,
        lines: [],
      }
      cursor++
      continue
    }

    if (trimmed === EOF_MARKER) {
      if (pending === undefined || pending.lines.length === 0) {
        throw invalid("Update hunk does not contain any lines")
      }
      pending.eof = true
      cursor++
      continue
    }

    if (pending?.eof === true) {
      // Después del ancla de fin de archivo solo valen líneas en blanco o un nuevo `@@`.
      if (trimmed === "") {
        cursor++
        continue
      }
      throw invalid(`Expected update hunk to start with '@@', got: '${line}'`)
    }

    if (pending === undefined) pending = { eof: false, lines: [] }
    if (trimmed === "") {
      pending.lines.push({ kind: "context", text: "" })
    } else if (line.startsWith("+")) {
      pending.lines.push({ kind: "add", text: line.slice(1) })
    } else if (line.startsWith("-")) {
      pending.lines.push({ kind: "remove", text: line.slice(1) })
    } else if (line.startsWith(" ")) {
      pending.lines.push({ kind: "context", text: line.slice(1) })
    } else {
      throw invalid(
        `Unexpected line found in update hunk: '${line}'. Every line should start with ' ' ` +
          "(context), '+' (added) or '-' (removed)",
      )
    }
    cursor++
  }
  flush()
  // El `change?` es opcional en la gramática: un `Move to:` sin hunks es un movimiento puro.
  if (chunks.length === 0 && moveTo === undefined) {
    throw invalid(`Update file hunk for '${path}' is empty`)
  }
  return {
    file: {
      operation: "update",
      path,
      ...(moveTo === undefined ? {} : { moveTo }),
      chunks,
    },
    next: cursor,
  }
}

function readPath(line: string, marker: string): string {
  const value = line.trim().slice(marker.length).trim()
  if (value.length === 0) throw invalid(`A patch header needs a path: '${line.trim()}'`)
  return value
}

function isHunkHeader(line: string): boolean {
  const trimmed = line.trim()
  return trimmed.startsWith(ADD_MARKER) || trimmed.startsWith(UPDATE_MARKER) ||
    trimmed.startsWith(DELETE_MARKER) || trimmed === END_MARKER ||
    trimmed.startsWith(ENVIRONMENT_MARKER)
}

/** Strip del heredoc que algunos modelos usan para envolver el patch (Codex lenient). */
function stripHeredoc(text: string): string {
  const lines = text.split("\n")
  if (lines.length < 4) return text
  const header = lines[0]!.trim()
  if (!header.startsWith("<<")) return text
  const delimiter = /^<<-?\s*["']?([A-Za-z0-9_]+)["']?$/.exec(header)?.[1]
  if (delimiter === undefined) return text
  if (!lines.at(-1)!.trim().endsWith(delimiter)) return text
  return lines.slice(1, -1).join("\n").trim()
}

// --- matching ---------------------------------------------------------------

const LEVELS = ["exact", "rstrip", "trim"] as const
type MatchLevel = (typeof LEVELS)[number]

/** Busca la primera coincidencia del patrón desde `start`, con la escalera de Codex. */
function findFirst(
  lines: readonly string[],
  pattern: readonly string[],
  start: number,
): number | undefined {
  if (pattern.length === 0) return start
  if (pattern.length > lines.length) return undefined
  for (const level of LEVELS) {
    for (let index = start; index + pattern.length <= lines.length; index++) {
      if (matchesAt(lines, pattern, index, level)) return index
    }
  }
  return undefined
}

/**
 * Busca el patrón y exige **una sola** coincidencia en el nivel donde aparece.
 *
 * La escalera para en el primer nivel con acierto; si ese nivel encuentra más de una posición, el
 * patch es ambiguo y no se aplica. `eof` restringe la búsqueda al final del archivo.
 */
function findUnique(
  lines: readonly string[],
  pattern: readonly string[],
  start: number,
  eof: boolean,
  path: string,
): { readonly index: number; readonly fuzzy: boolean } | undefined {
  if (pattern.length === 0) return { index: Math.min(start, lines.length), fuzzy: false }
  if (pattern.length > lines.length) return undefined
  const from = eof ? Math.max(start, lines.length - pattern.length) : start
  for (const level of LEVELS) {
    const matches: number[] = []
    for (let index = from; index + pattern.length <= lines.length; index++) {
      if (matchesAt(lines, pattern, index, level)) matches.push(index)
    }
    if (matches.length > 1) {
      throw invalid(
        `The patch context matches ${matches.length} places in ${path}. Add more context to make ` +
          "the block unique.",
      )
    }
    if (matches.length === 1) {
      return { index: matches[0]!, fuzzy: level !== "exact" }
    }
  }
  return undefined
}

function matchesAt(
  lines: readonly string[],
  pattern: readonly string[],
  start: number,
  level: MatchLevel,
): boolean {
  for (let offset = 0; offset < pattern.length; offset++) {
    const current = lines[start + offset]!
    const expected = pattern[offset]!
    if (level === "exact" && current !== expected) return false
    if (level === "rstrip" && current.trimEnd() !== expected.trimEnd()) return false
    if (level === "trim" && current.trim() !== expected.trim()) return false
  }
  return true
}

// --- source lines -----------------------------------------------------------

interface SourceLine {
  readonly text: string
  ending: string | null
}

interface SourceFile {
  readonly lines: readonly SourceLine[]
  readonly preferred: string
}

interface Replacement {
  readonly start: number
  readonly oldLength: number
  readonly segment: readonly SourceLine[]
}

interface ChunkSides {
  readonly anchor?: string
  readonly oldLines: readonly string[]
  readonly newLines: readonly string[]
  readonly lines: readonly PatchLine[]
}

function sidesOf(chunk: PatchChunk): ChunkSides {
  return {
    ...(chunk.anchor === undefined ? {} : { anchor: chunk.anchor }),
    oldLines: chunk.lines.filter((line) => line.kind !== "add").map((line) => line.text),
    newLines: chunk.lines.filter((line) => line.kind !== "remove").map((line) => line.text),
    lines: chunk.lines,
  }
}

/** Divide el texto en líneas conservando su final; el primero visto es el preferido. */
function parseSource(text: string): SourceFile {
  const lines: SourceLine[] = []
  let preferred: string | undefined
  let start = 0
  for (let cursor = 0; cursor < text.length; cursor++) {
    const character = text[cursor]!
    let ending: string | undefined
    if (character === "\r") ending = text[cursor + 1] === "\n" ? "\r\n" : "\r"
    else if (character === "\n") ending = "\n"
    else continue
    preferred ??= ending
    lines.push({ text: text.slice(start, cursor), ending })
    cursor += ending.length - 1
    start = cursor + 1
  }
  if (start < text.length) lines.push({ text: text.slice(start), ending: null })
  return { lines, preferred: preferred ?? "\n" }
}

function invalid(reason: string): HarnessError {
  return new HarnessError(HarnessErrorCode.INVALID_INPUT, reason)
}
