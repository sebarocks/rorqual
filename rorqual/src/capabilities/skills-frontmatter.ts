/**
 * Parser del frontmatter de una skill (M24).
 *
 * El formato es el de Agent Skills: un archivo `SKILL.md` con un bloque YAML entre `---`, un cuerpo
 * Markdown libre y un puñado de campos. No hay dependencias de YAML en el proyecto y añadir una
 * rompería la invariante de cero dependencias de runtime, así que aquí vive un **subconjunto
 * documentado** elegido por lo que el mundo escribe de verdad:
 *
 * - BOM opcional y CRLF.
 * - Escalares sin comillas, entre comillas simples o dobles y bloques `|` y `>`.
 * - `metadata` como mapa anidado de string a string; números y booleanos se convierten.
 * - La **primera** aparición de `:` separa clave y valor, así que
 *   `description: Use this when: the user asks about PDFs` se conserva entera.
 *
 * Lo que **no** acepta, y es deliberado: anclas y alias (`&`/`*`), etiquetas, JSON inline, listas de
 * primer nivel y cualquier YAML que dependa de indentación más allá de `metadata`. Un archivo que
 * dependa de eso se omite con un diagnóstico legible en vez de cargarse a medias.
 *
 * La validación es **indulgente**: un valor fuera de las longitudes del estándar se recorta con un
 * aviso y la skill sigue viva. Sólo el YAML ilegible omite la skill aquí; decidir si una skill se
 * anuncia o no es del componente (`skills.ts`), que conoce el directorio y la precedencia.
 */

/** Regex del estándar: minúsculas y dígitos separados por un guion, sin guiones en los extremos. */
export const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Longitud máxima de `name` según el estándar. */
export const SKILL_MAX_NAME = 64
/** Longitud máxima de `description` según el estándar. */
export const SKILL_MAX_DESCRIPTION = 1024
/** Longitud máxima de `compatibility` según el estándar. */
export const SKILL_MAX_COMPATIBILITY = 500

/** Diagnóstico de parseo: un aviso que acompaña a la skill, no un fallo. */
export interface SkillParseDiagnostic {
  readonly level: "warn" | "info"
  readonly message: string
}

/** Campos del estándar que el contrato tipa. Las claves desconocidas se ignoran. */
export interface SkillFrontmatter {
  readonly name?: string
  readonly description?: string
  readonly license?: string
  readonly compatibility?: string
  /** Mapa de string a string, como pide el estándar. */
  readonly metadata?: Readonly<Record<string, string>>
  /**
   * Valor de `allowed-tools`, ya dividido en nombres.
   *
   * Se conserva para mostrarlo y **no** se aplica: ninguna skill amplía la política de la sesión
   * (D230).
   */
  readonly allowedTools?: readonly string[]
}

/** Resultado del parseo: la skill o el motivo por el que se omite. */
export type SkillParseResult =
  | {
    readonly ok: true
    readonly frontmatter: SkillFrontmatter
    /** Cuerpo Markdown sin el frontmatter y sin líneas en blanco en los extremos. */
    readonly body: string
    readonly diagnostics: readonly SkillParseDiagnostic[]
  }
  | { readonly ok: false; readonly message: string }

const OPEN = "---"
const CLOSE = "---"

/**
 * Parsea un `SKILL.md` completo.
 *
 * Falla cerrado sólo cuando no hay frontmatter o el bloque no se puede leer: una skill sin cuerpo
 * sigue siendo válida, pero una sin delimitadores no es el formato del estándar.
 */
export function parseSkillFile(source: string): SkillParseResult {
  const text = source.startsWith("\uFEFF") ? source.slice(1) : source
  const lines = splitLines(text)
  const first = lines[0]
  if (first === undefined || first.text.trimEnd() !== OPEN) {
    return { ok: false, message: `missing frontmatter: the file must start with a "${OPEN}" line` }
  }
  let closing = -1
  for (let index = 1; index < lines.length; index++) {
    const line = lines[index]
    if (line !== undefined && line.text.trimEnd() === CLOSE && leadingSpaces(line.text) === 0) {
      closing = index
      break
    }
  }
  if (closing === -1) {
    return { ok: false, message: `unterminated frontmatter: no closing "${CLOSE}" line` }
  }
  const diagnostics: SkillParseDiagnostic[] = []
  const parsed = parseBlock(
    lines.slice(1, closing).map((line) => line.text),
    diagnostics,
  )
  if (parsed === undefined) return { ok: false, message: diagnostics.at(-1)?.message ?? "bad YAML" }
  const closingLine = lines[closing]
  const body = (closingLine === undefined ? "" : text.slice(closingLine.end))
    .replace(/^\n+/, "")
    .replace(/\s+$/, "")
  return { ok: true, frontmatter: buildFrontmatter(parsed, diagnostics), body, diagnostics }
}

/** Línea con el desplazamiento donde termina, para poder cortar el cuerpo sin reparsear. */
interface Line {
  readonly text: string
  readonly end: number
}

function splitLines(source: string): readonly Line[] {
  const lines: Line[] = []
  let start = 0
  for (let index = 0; index < source.length; index++) {
    if (source[index] !== "\n") continue
    lines.push({ text: source.slice(start, index).replace(/\r$/, ""), end: index + 1 })
    start = index + 1
  }
  if (start < source.length) {
    lines.push({ text: source.slice(start).replace(/\r$/, ""), end: source.length })
  }
  return lines
}

function leadingSpaces(line: string): number {
  const match = /^[ \t]*/.exec(line)
  return match === null ? 0 : match[0].length
}

/** Valor de primer nivel: un escalar o el contenido anidado de la clave. */
type NestedValue = { readonly map: Record<string, string>; readonly list: readonly string[] }
type BlockValue = string | NestedValue

/** Estado del bloque que se está leyendo: un escalar multilínea o contenido anidado. */
type BlockState =
  | { readonly kind: "none" }
  | {
    readonly kind: "scalar"
    readonly key: string
    readonly style: "|" | ">" | "|-" | ">-"
    /** Ancho de la sangría del bloque; `-1` hasta que la primera línea con contenido lo fije. */
    base: number
    readonly lines: string[]
  }
  | {
    readonly kind: "nested"
    readonly key: string
    readonly base: number
    readonly map: Record<string, string>
    readonly list: string[]
  }

/**
 * Lee las líneas del frontmatter en pares clave/valor.
 *
 * Devuelve `undefined` y deja el motivo en `diagnostics` cuando encuentra algo que el subconjunto no
 * puede representar: una línea de primer nivel sin `:`, o indentación sin una clave que la explique.
 */
function parseBlock(
  lines: readonly string[],
  diagnostics: SkillParseDiagnostic[],
): Map<string, BlockValue> | undefined {
  const values = new Map<string, BlockValue>()
  let state: BlockState = { kind: "none" }
  let failing: string | undefined

  const flush = (): void => {
    if (state.kind === "scalar") {
      values.set(state.key, renderScalar(state))
    } else if (state.kind === "nested") {
      values.set(state.key, { map: state.map, list: state.list })
    }
    state = { kind: "none" }
  }

  for (const line of lines) {
    const blank = line.trim().length === 0
    const indent = leadingSpaces(line)

    if (state.kind === "scalar") {
      if (blank) {
        state.lines.push("")
        continue
      }
      // La sangría del bloque la fija su primera línea con contenido: así se tolera cualquier ancho
      // y las líneas posteriores se cortan por la misma base.
      if (state.base === -1) state.base = indent
      if (indent >= state.base) {
        state.lines.push(line.slice(state.base))
        continue
      }
      flush()
    }
    if (state.kind === "nested" && !blank && indent >= state.base) {
      const content = line.slice(state.base).trim()
      if (content.startsWith("- ") || content === "-") {
        state.list.push(parseScalar(content.slice(1).trim()))
      } else {
        const entry = splitEntry(content)
        if (entry === undefined) {
          failing = `invalid nested line under "${state.key}": ${line.trim()}`
          break
        }
        state.map[entry.key] = parseScalar(entry.value)
      }
      continue
    }
    flush()
    if (blank) continue
    if (indent > 0) {
      failing = `unexpected indentation: ${line.trim()}`
      break
    }
    const entry = splitEntry(line)
    if (entry === undefined) {
      failing = `invalid frontmatter line: ${line.trim()}`
      break
    }
    const value = entry.value.trim()
    if (value === "|" || value === "|-" || value === ">" || value === ">-") {
      state = { kind: "scalar", key: entry.key, style: value, base: -1, lines: [] }
      continue
    }
    if (value.length > 0) {
      values.set(entry.key, parseScalar(value))
      continue
    }
    // Sin valor: el contenido puede venir indentado en las líneas siguientes. La sangría real se
    // fija con la primera línea no vacía, así que se acepta cualquier ancho.
    state = { kind: "nested", key: entry.key, base: 1, map: {}, list: [] }
  }
  if (failing === undefined && state.kind !== "none") flush()
  if (failing !== undefined) {
    diagnostics.push({ level: "warn", message: failing })
    return undefined
  }
  return values
}

/** Separa `clave: valor` por la **primera** aparición de `:`. */
function splitEntry(line: string): { readonly key: string; readonly value: string } | undefined {
  const index = line.indexOf(":")
  if (index <= 0) return undefined
  const key = line.slice(0, index).trim()
  if (key.length === 0 || /\s/.test(key)) return undefined
  return { key, value: line.slice(index + 1) }
}

/** Renderiza un escalar multilínea según su indicador de bloque. */
function renderScalar(state: {
  readonly style: "|" | ">" | "|-" | ">-"
  readonly lines: readonly string[]
}): string {
  const folded = state.style.startsWith(">")
  const strip = state.style.endsWith("-")
  const trimmed = [...state.lines]
  while (trimmed.length > 0 && trimmed.at(-1) === "") trimmed.pop()
  while (trimmed.length > 0 && trimmed[0] === "") trimmed.shift()
  let text: string
  if (!folded) {
    text = trimmed.join("\n")
  } else {
    const parts: string[] = []
    let paragraph: string[] = []
    for (const line of trimmed) {
      if (line.length === 0) {
        if (paragraph.length > 0) parts.push(paragraph.join(" "))
        paragraph = []
        parts.push("")
        continue
      }
      paragraph.push(line)
    }
    if (paragraph.length > 0) parts.push(paragraph.join(" "))
    text = parts.join("\n")
  }
  if (!strip && text.length > 0) text += "\n"
  return text
}

/** Quita comillas y resuelve los escapes que el subconjunto documenta. */
function parseScalar(raw: string): string {
  const value = raw.trim()
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    const inner = value.slice(1, -1)
    let out = ""
    for (let index = 0; index < inner.length; index++) {
      const char = inner[index]
      if (char !== "\\") {
        out += char
        continue
      }
      const next = inner[index + 1]
      if (next === undefined) break
      out += next === "n" ? "\n" : next === "t" ? "\t" : next
      index++
    }
    return out
  }
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replace(/''/g, "'")
  }
  return value
}

/** Convierte los valores leídos en el contrato tipado, recortando lo que exceda el estándar. */
function buildFrontmatter(
  values: ReadonlyMap<string, BlockValue>,
  diagnostics: SkillParseDiagnostic[],
): SkillFrontmatter {
  const name = readString(values.get("name"))
  const description = readString(values.get("description"))
  const license = readString(values.get("license"))
  const compatibility = readString(values.get("compatibility"))

  const frontmatter: {
    name?: string
    description?: string
    license?: string
    compatibility?: string
    metadata?: Readonly<Record<string, string>>
    allowedTools?: readonly string[]
  } = {}

  if (name !== undefined) {
    if (name.length > SKILL_MAX_NAME) {
      diagnostics.push({
        level: "warn",
        message: `name is ${name.length} characters; the standard allows ${SKILL_MAX_NAME}`,
      })
    }
    frontmatter.name = name.slice(0, SKILL_MAX_NAME)
    if (!SKILL_NAME_PATTERN.test(frontmatter.name)) {
      diagnostics.push({
        level: "warn",
        message:
          `name "${frontmatter.name}" must be lowercase alphanumeric words separated by single hyphens`,
      })
    }
  }
  if (description !== undefined) {
    if (description.length > SKILL_MAX_DESCRIPTION) {
      diagnostics.push({
        level: "warn",
        message:
          `description is ${description.length} characters; the standard allows ${SKILL_MAX_DESCRIPTION}`,
      })
    }
    frontmatter.description = description.slice(0, SKILL_MAX_DESCRIPTION)
  }
  if (license !== undefined && license.length > 0) frontmatter.license = license
  if (compatibility !== undefined && compatibility.length > 0) {
    if (compatibility.length > SKILL_MAX_COMPATIBILITY) {
      diagnostics.push({
        level: "warn",
        message:
          `compatibility is ${compatibility.length} characters; the standard allows ${SKILL_MAX_COMPATIBILITY}`,
      })
    }
    frontmatter.compatibility = compatibility.slice(0, SKILL_MAX_COMPATIBILITY)
  }

  const metadata = values.get("metadata")
  if (typeof metadata === "object") {
    frontmatter.metadata = { ...metadata.map }
  } else if (metadata !== undefined) {
    diagnostics.push({ level: "warn", message: "metadata must be a map of strings; ignored" })
  }

  const allowed = values.get("allowed-tools")
  if (typeof allowed === "string") {
    const names = allowed.split(/\s+/).filter((entry) => entry.length > 0)
    if (names.length > 0) frontmatter.allowedTools = names
  } else if (typeof allowed === "object" && allowed.list.length > 0) {
    frontmatter.allowedTools = allowed.list
  }
  return frontmatter
}

function readString(value: BlockValue | undefined): string | undefined {
  return typeof value === "string" ? value : undefined
}
