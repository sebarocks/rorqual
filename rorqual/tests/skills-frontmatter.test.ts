/**
 * Pruebas del parser de frontmatter de skills (M24).
 *
 * Cubren el subconjunto documentado de §4.4: delimitadores, escalares, bloques, `metadata`, la
 * indulgencia con los dos puntos sin comillas y la validación con recorte de los campos del
 * estándar. También los casos que **omiten** la skill: sin delimitadores o con YAML que el
 * subconjunto no puede representar.
 */
import { assertEquals, assertStringIncludes } from "@std/assert"
import {
  parseSkillFile,
  SKILL_MAX_COMPATIBILITY,
  SKILL_MAX_DESCRIPTION,
  SKILL_MAX_NAME,
  type SkillParseResult,
} from "../mod.ts"

function parsed(source: string): Extract<SkillParseResult, { ok: true }> {
  const result = parseSkillFile(source)
  if (!result.ok) throw new Error(`expected a parsed skill: ${result.message}`)
  return result
}

function rejected(source: string): string {
  const result = parseSkillFile(source)
  if (result.ok) throw new Error("expected the file to be rejected")
  return result.message
}

function messages(source: string): readonly string[] {
  return parsed(source).diagnostics.map((diagnostic) => diagnostic.message)
}

Deno.test("skills: un frontmatter mínimo produce nombre, descripción y cuerpo", () => {
  const result = parsed(
    "---\nname: pdf-processing\ndescription: Extract text from PDFs\n---\n# PDF\n\nBody.\n",
  )
  assertEquals(result.frontmatter.name, "pdf-processing")
  assertEquals(result.frontmatter.description, "Extract text from PDFs")
  assertEquals(result.body, "# PDF\n\nBody.")
  assertEquals(result.diagnostics.length, 0)
})

Deno.test("skills: los campos opcionales se parsean", () => {
  const result = parsed(
    [
      "---",
      "name: pdf-processing",
      "description: Extract text from PDFs",
      "license: MIT",
      "compatibility: needs python3 and pdftotext",
      "allowed-tools: Read Write Bash",
      "metadata:",
      "  author: ana",
      "  version: 3",
      "---",
      "Body.",
    ].join("\n"),
  )
  assertEquals(result.frontmatter.license, "MIT")
  assertEquals(result.frontmatter.compatibility, "needs python3 and pdftotext")
  assertEquals(result.frontmatter.allowedTools, ["Read", "Write", "Bash"])
  assertEquals(result.frontmatter.metadata, { author: "ana", version: "3" })
})

Deno.test("skills: comillas simples y dobles con escapes", () => {
  const result = parsed(
    [
      "---",
      'name: "quoted-skill"',
      'description: "Use \\"quotes\\" and a \\\\ backslash"',
      "license: 'MIT'",
      "---",
      "Body.",
    ].join("\n"),
  )
  assertEquals(result.frontmatter.name, "quoted-skill")
  assertEquals(result.frontmatter.description, 'Use "quotes" and a \\ backslash')
  assertEquals(result.frontmatter.license, "MIT")
})

Deno.test("skills: los bloques | y > conservan y pliegan líneas", () => {
  const literal = parsed(
    ["---", "name: a", "description: |", "  Line one.", "  Line two.", "---", "Body."].join("\n"),
  )
  assertEquals(literal.frontmatter.description, "Line one.\nLine two.\n")
  const folded = parsed(
    ["---", "name: a", "description: >", "  Line one.", "  Line two.", "---", "Body."].join("\n"),
  )
  assertEquals(folded.frontmatter.description, "Line one. Line two.\n")
  const stripped = parsed(
    ["---", "name: a", "description: |-", "  Only line", "---", "Body."].join("\n"),
  )
  assertEquals(stripped.frontmatter.description, "Only line")
})

Deno.test("skills: metadata anidado convierte números y booleanos a string", () => {
  const result = parsed(
    [
      "---",
      "name: a",
      "description: b",
      "metadata:",
      "  pages: 12",
      "  draft: false",
      "---",
      "Body.",
    ].join("\n"),
  )
  assertEquals(result.frontmatter.metadata, { pages: "12", draft: "false" })
})

Deno.test("skills: una descripción con dos puntos sin comillas se conserva entera", () => {
  const result = parsed(
    "---\nname: a\ndescription: Use this skill when: the user asks about PDFs\n---\nBody.",
  )
  assertEquals(result.frontmatter.description, "Use this skill when: the user asks about PDFs")
})

Deno.test("skills: BOM y CRLF se toleran", () => {
  const result = parsed(
    "\uFEFF---\r\nname: a\r\ndescription: b\r\n---\r\nBody line\r\nSecond",
  )
  assertEquals(result.frontmatter.name, "a")
  assertStringIncludes(result.body, "Body line")
})

Deno.test("skills: sin apertura o sin cierre el archivo se omite", () => {
  assertStringIncludes(rejected("name: a\ndescription: b\n"), "missing frontmatter")
  assertStringIncludes(rejected("---\nname: a\ndescription: b\n"), "unterminated frontmatter")
})

Deno.test("skills: una línea que no es clave/valor omite el archivo", () => {
  const message = rejected("---\nname: a\ndescription: b\nthis is not YAML\n---\nBody.")
  assertStringIncludes(message, "invalid frontmatter line")
})

Deno.test("skills: una indentación inesperada omite el archivo", () => {
  const message = rejected("---\n  name: a\ndescription: b\n---\nBody.")
  assertStringIncludes(message, "unexpected indentation")
})

Deno.test("skills: un name ausente no impide el parseo", () => {
  const result = parsed("---\ndescription: b\n---\nBody.")
  assertEquals(result.frontmatter.name, undefined)
  assertEquals(result.frontmatter.description, "b")
})

Deno.test("skills: un name largo se recorta con aviso", () => {
  const long = "a".repeat(SKILL_MAX_NAME + 10)
  const result = parsed(`---\nname: ${long}\ndescription: b\n---\nBody.`)
  assertEquals(result.frontmatter.name?.length, SKILL_MAX_NAME)
  assertStringIncludes(messages(`---\nname: ${long}\ndescription: b\n---`).join(" "), "allows 64")
})

Deno.test("skills: un name que no es kebab deja aviso pero no omite", () => {
  const result = parsed("---\nname: Not_Kebab\ndescription: b\n---\nBody.")
  assertEquals(result.frontmatter.name, "Not_Kebab")
  assertStringIncludes(result.diagnostics.map((entry) => entry.message).join(" "), "lowercase")
})

Deno.test("skills: una descripción enorme se recorta con aviso", () => {
  const long = "x".repeat(SKILL_MAX_DESCRIPTION + 20)
  const result = parsed(`---\nname: a\ndescription: ${long}\n---\nBody.`)
  assertEquals(result.frontmatter.description?.length, SKILL_MAX_DESCRIPTION)
  assertStringIncludes(result.diagnostics.map((entry) => entry.message).join(" "), "allows 1024")
})

Deno.test("skills: las claves desconocidas se ignoran sin ruido", () => {
  const result = parsed(
    ["---", "name: a", "description: b", "argument-hint: something", "---", "Body."].join("\n"),
  )
  assertEquals(Object.hasOwn(result.frontmatter, "argument-hint"), false)
  assertEquals(result.diagnostics.length, 0)
})

Deno.test("skills: allowed-tools acepta una lista indentada", () => {
  const result = parsed(
    ["---", "name: a", "description: b", "allowed-tools:", "  - Read", "  - Bash", "---"].join(
      "\n",
    ),
  )
  assertEquals(result.frontmatter.allowedTools, ["Read", "Bash"])
})

Deno.test("skills: compatibility de más de 500 se recorta", () => {
  const long = "c".repeat(SKILL_MAX_COMPATIBILITY + 5)
  const result = parsed(`---\nname: a\ndescription: b\ncompatibility: ${long}\n---`)
  assertEquals(result.frontmatter.compatibility?.length, SKILL_MAX_COMPATIBILITY)
})

Deno.test("skills: un cuerpo vacío es válido", () => {
  const result = parsed("---\nname: a\ndescription: b\n---\n")
  assertEquals(result.body, "")
})

Deno.test("skills: el frontmatter no viaja en el cuerpo", () => {
  const result = parsed("---\nname: a\ndescription: b\n---\n# Title\n\n---\n\nAfter a rule.\n")
  assertEquals(result.frontmatter.name, "a")
  assertStringIncludes(result.body, "# Title")
  assertStringIncludes(result.body, "After a rule.")
  assertEquals(result.body.includes("description: b"), false)
})
