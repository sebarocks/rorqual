/**
 * Pruebas del árbol de un artefacto (D210, A2.1).
 *
 * Fijan la identidad que se aprueba: la raíz no depende del orden de los archivos ni del host, dos
 * contenidos distintos no comparten raíz y una ruta que podría escapar del objeto se rechaza antes
 * de que el store escriba nada.
 */
import { assertEquals } from "@std/assert"
import {
  ARTIFACT_ENTRY,
  ARTIFACT_MAX_FILE_BYTES,
  ARTIFACT_MAX_FILES,
  ARTIFACT_MAX_TREE_BYTES,
  artifactEntry,
  type ArtifactTree,
  artifactTreeBytes,
  artifactTreeHash,
  artifactTreeRecords,
  HarnessError,
  HarnessErrorCode,
  readArtifactFile,
  readArtifactTree,
} from "../mod.ts"

const SOURCE =
  "export const component = { inject: [], provide: [], apply: async function* () {} }\n"
const LOGO = '<svg xmlns="http://www.w3.org/2000/svg"/>\n'

/** Fixture compartida con el contrato de plataforma: la raíz no puede cambiar por runtime. */
const FIXTURE_HASH = "a7f443a1895188e5"

function tree(files: readonly { readonly path: string; readonly content: string }[]): ArtifactTree {
  return readArtifactTree({ files })
}

function failure(value: unknown): HarnessError {
  try {
    readArtifactTree(value)
  } catch (error) {
    if (error instanceof HarnessError) return error
    throw error
  }
  throw new Error("expected the artifact tree to be rejected")
}

Deno.test("árbol: la raíz no depende del orden de los archivos", async () => {
  const files = [
    { path: ARTIFACT_ENTRY, content: SOURCE },
    { path: "assets/logo.svg", content: LOGO },
  ]
  const first = tree(files)
  const reordered = tree([...files].reverse())
  assertEquals(
    first.files.map((file) => file.path),
    ["assets/logo.svg", ARTIFACT_ENTRY],
  )
  assertEquals(await artifactTreeHash(first), FIXTURE_HASH)
  assertEquals(await artifactTreeHash(reordered), FIXTURE_HASH)
})

Deno.test("árbol: otro contenido u otra ruta cambia la raíz", async () => {
  const base = tree([{ path: ARTIFACT_ENTRY, content: SOURCE }])
  const otherContent = tree([{ path: ARTIFACT_ENTRY, content: `${SOURCE}// otro\n` }])
  const otherPath = tree([{ path: "entry.js", content: SOURCE }])
  const withAsset = tree([
    { path: ARTIFACT_ENTRY, content: SOURCE },
    { path: "assets/logo.svg", content: LOGO },
  ])
  const root = await artifactTreeHash(base)
  assertEquals(root === await artifactTreeHash(otherContent), false)
  assertEquals(root === await artifactTreeHash(otherPath), false)
  assertEquals(root === await artifactTreeHash(withAsset), false)
  assertEquals(/^[0-9a-f]{16}$/.test(root), true)
})

Deno.test("árbol: el registro ordena por ruta y da el hash de cada archivo", async () => {
  const records = await artifactTreeRecords(tree([
    { path: ARTIFACT_ENTRY, content: SOURCE },
    { path: "assets/logo.svg", content: LOGO },
  ]))
  assertEquals(records.map((record) => record.path), ["assets/logo.svg", ARTIFACT_ENTRY])
  assertEquals(records.every((record) => /^[0-9a-f]{16}$/.test(record.hash)), true)
})

Deno.test("árbol: una ruta que escapa o usa el separador del host se rechaza", () => {
  const paths = [
    "../x",
    "a/../../x",
    "/x",
    "C:/x",
    "a\\b",
    "a//b",
    "a/./b",
    "",
    "a/",
    "a:b",
    "a b",
    "a\u0000b",
  ]
  for (const path of paths) {
    const error = failure({ files: [{ path, content: "x" }] })
    assertEquals(error.code, HarnessErrorCode.INVALID_INPUT, path)
    assertEquals(error.message.includes("path"), true, path)
  }
})

Deno.test("árbol: dos rutas que colisionan en un host sin mayúsculas se rechazan", () => {
  const error = failure({
    files: [
      { path: "assets/Logo.svg", content: "a" },
      { path: "assets/logo.svg", content: "b" },
    ],
  })
  assertEquals(error.code, HarnessErrorCode.INVALID_INPUT)
  assertEquals(error.message.includes("case-insensitive"), true)
})

Deno.test("árbol: un archivo repetido se rechaza", () => {
  const error = failure({
    files: [
      { path: ARTIFACT_ENTRY, content: "a" },
      { path: ARTIFACT_ENTRY, content: "b" },
    ],
  })
  assertEquals(error.message.includes("repeats"), true)
})

Deno.test("árbol: la forma debe ser un objeto con files y sin claves de más", () => {
  assertEquals(failure([]).code, HarnessErrorCode.INVALID_INPUT)
  assertEquals(failure({}).message.includes("files"), true)
  assertEquals(failure({ files: [] }).message.includes("at least one"), true)
  assertEquals(
    failure({ files: [{ path: "a", content: "x" }], extra: 1 }).message,
    'artifact tree does not accept "extra"',
  )
  assertEquals(
    failure({ files: [{ path: "a", content: "x", mode: "755" }] }).message,
    'files[0] does not accept "mode"',
  )
})

Deno.test("árbol: el contenido no admite NUL ni Unicode mal formado", () => {
  assertEquals(
    failure({ files: [{ path: "a", content: "x\u0000y" }] }).message.includes("NUL"),
    true,
  )
  assertEquals(
    failure({ files: [{ path: "a", content: "\uD800" }] }).message.includes("Unicode"),
    true,
  )
  assertEquals(failure({ files: [{ path: "a", content: 1 }] }).code, HarnessErrorCode.INVALID_INPUT)
})

Deno.test("árbol: el tope por archivo y el total están acotados", () => {
  const tooLarge = "a".repeat(ARTIFACT_MAX_FILE_BYTES + 1)
  const error = failure({ files: [{ path: ARTIFACT_ENTRY, content: tooLarge }] })
  assertEquals(error.message.includes(String(ARTIFACT_MAX_FILE_BYTES)), true)

  const files = Array.from({ length: 17 }, (_, index) => ({
    path: `assets/${index}.txt`,
    content: "a".repeat(ARTIFACT_MAX_FILE_BYTES),
  }))
  const total = failure({ files })
  assertEquals(total.message.includes(String(ARTIFACT_MAX_TREE_BYTES)), true)
})

Deno.test("árbol: el número de archivos está acotado", () => {
  const files = Array.from({ length: ARTIFACT_MAX_FILES + 1 }, (_, index) => ({
    path: `assets/${index}.txt`,
    content: "x",
  }))
  const error = failure({ files })
  assertEquals(error.message.includes(String(ARTIFACT_MAX_FILES)), true)
})

Deno.test("árbol: un árbol sin mod.js es dato válido y no tiene entrada", () => {
  const data = tree([{ path: "assets/logo.svg", content: LOGO }])
  assertEquals(artifactEntry(data), undefined)
  assertEquals(readArtifactFile(data, "assets/logo.svg"), LOGO)
  assertEquals(readArtifactFile(data, "missing.svg"), undefined)
  assertEquals(artifactTreeBytes(data), LOGO.length)
})

Deno.test("árbol: mod.js es la entrada y los bytes cuentan UTF-8", () => {
  const data = tree([
    { path: ARTIFACT_ENTRY, content: SOURCE },
    { path: "assets/nota.txt", content: "café\n" },
  ])
  assertEquals(artifactEntry(data)?.path, ARTIFACT_ENTRY)
  assertEquals(readArtifactFile(data, ARTIFACT_ENTRY), SOURCE)
  // "café\n" son 6 bytes, no 5: el tope se mide sobre el contenido codificado.
  assertEquals(artifactTreeBytes(data), new TextEncoder().encode(SOURCE).length + 6)
})
