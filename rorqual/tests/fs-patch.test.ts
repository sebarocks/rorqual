/**
 * Parser y aplicación del patch de Codex (D255).
 *
 * Los casos son los del patch de Codex adaptados a la guarda de Rorqual: la gramática es la misma,
 * pero un bloque ambiguo no se aplica. Las pruebas puras fijan el parser, el matching en escalera y
 * la conservación de finales de línea.
 */
import { assertEquals, assertThrows } from "@std/assert"
import { applyUpdate, parsePatch, type PatchChunk } from "../src/fs-patch.ts"
import { HarnessError, HarnessErrorCode } from "../mod.ts"

/** Un hunk de `Update` a partir de líneas con prefijo, como las del parche. */
function chunk(
  lines: readonly string[],
  options: { anchor?: string; eof?: boolean } = {},
): PatchChunk {
  return {
    ...(options.anchor === undefined ? {} : { anchor: options.anchor }),
    eof: options.eof === true,
    lines: lines.map((line) => {
      if (line.startsWith("+")) return { kind: "add" as const, text: line.slice(1) }
      if (line.startsWith("-")) return { kind: "remove" as const, text: line.slice(1) }
      return { kind: "context" as const, text: line.startsWith(" ") ? line.slice(1) : line }
    }),
  }
}

function assertInvalid(action: () => unknown, includes?: string): void {
  const error = assertThrows(action, HarnessError)
  assertEquals((error as HarnessError).code, HarnessErrorCode.INVALID_INPUT)
  if (includes !== undefined) {
    assertEquals((error as HarnessError).message.includes(includes), true)
  }
}

Deno.test("parsea un patch con add, update, move y delete", () => {
  const patch = parsePatch(`*** Begin Patch
*** Add File: src/new.ts
+export const x = 1
*** Update File: src/app.ts
*** Move to: src/main.ts
@@ function main() {
 const a = 1
-const b = 2
+const b = 3
*** End of File
*** Delete File: src/old.ts
*** End Patch`)

  assertEquals(patch.files.length, 3)
  const [add, update, remove] = patch.files
  assertEquals(add, { operation: "add", path: "src/new.ts", content: "export const x = 1\n" })
  assertEquals(update?.operation, "update")
  if (update?.operation === "update") {
    assertEquals(update.path, "src/app.ts")
    assertEquals(update.moveTo, "src/main.ts")
    assertEquals(update.chunks.length, 1)
    assertEquals(update.chunks[0]?.anchor, "function main() {")
    assertEquals(update.chunks[0]?.eof, true)
    assertEquals(update.chunks[0]?.lines, [
      { kind: "context", text: "const a = 1" },
      { kind: "remove", text: "const b = 2" },
      { kind: "add", text: "const b = 3" },
    ])
  }
  assertEquals(remove, { operation: "delete", path: "src/old.ts" })
})

Deno.test("tolera el heredoc y los marcadores con espacios (Codex lenient)", () => {
  const patch = parsePatch(`<<'EOF'
*** Begin Patch
*** Add File:  a.txt
+uno
*** End Patch
EOF`)
  assertEquals(patch.files.length, 1)
  assertEquals(patch.files[0], { operation: "add", path: "a.txt", content: "uno\n" })
})

Deno.test("rechaza un patch vacío, sin marcadores o con Environment ID", () => {
  assertInvalid(() => parsePatch("*** Begin Patch\n*** End Patch"), "does not contain any hunks")
  assertInvalid(() => parsePatch("hola"), "first line")
  assertInvalid(() => parsePatch("*** Begin Patch\n*** Add File: a\n+x\n"), "last line")
  assertInvalid(
    () => parsePatch("*** Begin Patch\n*** Environment ID: remote\n*** End Patch"),
    "not supported",
  )
  assertInvalid(() => parsePatch("*** Begin Patch\n*** Update File: a\n*** End Patch"), "empty")
  assertInvalid(
    () => parsePatch("*** Begin Patch\n*** Add File: a\nsin prefijo\n*** End Patch"),
    "must start with '+'",
  )
})

Deno.test("aplica un add, un cambio exacto y un borrado de líneas", () => {
  const applied = applyUpdate("a.txt", "line1\nline2\n", [
    chunk(["+added line 1", "+added line 2"]),
  ])
  assertEquals(applied.content, "line1\nline2\nadded line 1\nadded line 2\n")
  assertEquals(applied.additions, 2)
  assertEquals(applied.deletions, 0)
  assertEquals(applied.fuzzy, false)

  const deletion = applyUpdate("a.txt", "a\nb\nc\n", [chunk(["-b"])])
  assertEquals(deletion.content, "a\nc\n")
  assertEquals(deletion.deletions, 1)
})

Deno.test("el marcador End of File exige el bloque al final", () => {
  const applied = applyUpdate("tail.txt", "first\nsecond\n", [
    chunk([" first", "-second", "+second updated"], { eof: true }),
  ])
  assertEquals(applied.content, "first\nsecond updated\n")

  assertInvalid(
    () =>
      applyUpdate("tail.txt", "second\nfirst\n", [
        chunk([" first", "-second", "+second updated"], { eof: true }),
      ]),
    "Failed to find",
  )
})

Deno.test("el ancla @@ mueve el cursor antes de buscar el bloque", () => {
  const applied = applyUpdate(
    "app.ts",
    "class A {\n  foo\n}\nclass B {\n  bar\n}\n",
    [chunk(["  bar", "+  baz"], { anchor: "class B {" })],
  )
  assertEquals(applied.content, "class A {\n  foo\n}\nclass B {\n  bar\n  baz\n}\n")
})

Deno.test("la coincidencia debe ser única: un bloque repetido es ambiguo", () => {
  assertInvalid(
    () => applyUpdate("a.txt", "a\nb\na\nb\n", [chunk(["-a", "-b", "+c"])]),
    "matches 2 places",
  )
})

Deno.test("un match no exacto se aplica y se marca fuzzy", () => {
  const applied = applyUpdate("a.txt", "    hello   \nworld\n", [chunk(["-hello", "+hi"])])
  assertEquals(applied.content, "hi\nworld\n")
  assertEquals(applied.fuzzy, true)
})

Deno.test("conserva los finales CRLF en contexto y en líneas insertadas", () => {
  const text = "one\r\ntwo\r\nthree\r\n"
  const applied = applyUpdate("lines.txt", text, [
    chunk(["-one", "+ONE", " two", "+between", " three"]),
  ])
  assertEquals(applied.content, "ONE\r\ntwo\r\nbetween\r\nthree\r\n")
})

Deno.test("conserva finales mixtos en las líneas de contexto", () => {
  // "one\r\ntwo\rthree\nfour\r\n": el contexto conserva CR y LF donde estaban.
  const text = "one\r\ntwo\rthree\nfour\r\n"
  const applied = applyUpdate("lines.txt", text, [
    chunk([" one", " two", "-three", "+THREE", " four"]),
  ])
  assertEquals(applied.content, "one\r\ntwo\rTHREE\r\nfour\r\n")
})

Deno.test("un archivo sin salto final gana uno al pasar por un patch", () => {
  const applied = applyUpdate("a.txt", "a", [chunk(["-a", "+b"])])
  assertEquals(applied.content, "b\n")
})

Deno.test("rechaza un bloque que no existe y un hunk vacío", () => {
  assertInvalid(
    () => applyUpdate("a.txt", "a\n", [chunk(["-missing", "+x"])]),
    "Failed to find",
  )
  assertInvalid(
    () => parsePatch("*** Begin Patch\n*** Update File: a\n@@\n*** End Patch"),
    "does not contain",
  )
})
