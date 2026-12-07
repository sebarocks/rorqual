/**
 * Almacén de snapshots (M0b): namespace, escritura atómica y ausencia de escritura parcial.
 *
 * Usa el filesystem en memoria de la suite, así que el temporal y el `rename` son observables.
 */
import { assertEquals, assertRejects } from "@std/assert"
import { Context } from "../src/contracts.ts"
import { cacheComponent, llmCache } from "../mod.ts"
import "../src/contracts.ts"
import type { HarnessError } from "../src/errors.ts"
import { MemorySessionFileSystem } from "./support/harness.ts"

const encoder = new TextEncoder()
const decoder = new TextDecoder()

function store(fileSystem = new MemorySessionFileSystem(), root = "/home/test/providers") {
  return llmCache({ root, fileSystem, createTemp: () => "tmp" })
}

Deno.test("caché: escribe y lee bajo el namespace sin tocar fuera de la raíz", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const cache = store(fileSystem)
  await cache.write("providers", "fake/models.json", encoder.encode('{"a":1}'))
  assertEquals(decoder.decode(await cache.read("providers", "fake/models.json")), '{"a":1}')
  assertEquals(await cache.read("providers", "fake/otro.json"), undefined)
  assertEquals(await fileSystem.listFiles("/home/test/providers/providers/fake"), ["models.json"])

  await cache.remove("providers", "fake/models.json")
  assertEquals(await cache.read("providers", "fake/models.json"), undefined)
})

Deno.test("caché: borrar una clave ausente no es un error", async () => {
  const memory = new MemorySessionFileSystem()
  // El puerto real de sesiones lanza `NotFound` si el archivo no existe; el caché debe tolerarlo
  // porque invalidar un snapshot o un marcador de fallo que aún no existe es parte del alta.
  const cache = llmCache({
    root: "/home/test/providers",
    createTemp: () => "tmp",
    fileSystem: {
      ensureDirectory: (path) => memory.ensureDirectory(path),
      readTextFile: (path) => memory.readTextFile(path),
      appendTextFile: (path, content) => memory.appendTextFile(path, content),
      rename: (from, to) => memory.rename(from, to),
      remove: async (path) => {
        if (await memory.readTextFile(path) === undefined) throw new Error(`NotFound: ${path}`)
        await memory.remove(path)
      },
    },
  })
  await cache.remove("providers", "fake/models.json")
  await cache.write("providers", "fake/models.json", encoder.encode("{}"))
  await cache.remove("providers", "fake/models.json")
  assertEquals(await cache.read("providers", "fake/models.json"), undefined)
})

Deno.test("caché: un segmento inválido falla con invalid_input", async () => {
  const cache = store()
  for (
    const [namespace, key] of [
      ["../escape", "a"],
      ["providers", "../escape"],
      ["providers", "a/../../b"],
      ["", "a"],
      ["providers", ""],
    ] as const
  ) {
    const error = await assertRejects(() => cache.write(namespace, key, encoder.encode("x")))
    assertEquals((error as HarnessError).code, "invalid_input", `${namespace}/${key}`)
  }
})

Deno.test("caché: si publicar falla, el contenido anterior queda intacto y sin temporales", async () => {
  const fileSystem = new MemorySessionFileSystem()
  await fileSystem.appendTextFile("/home/test/providers/providers/fake/models.json", "viejo")
  const cache = llmCache({
    root: "/home/test/providers",
    createTemp: () => "tmp",
    fileSystem: {
      ensureDirectory: (path) => fileSystem.ensureDirectory(path),
      readTextFile: (path) => fileSystem.readTextFile(path),
      appendTextFile: (path, content) => fileSystem.appendTextFile(path, content),
      remove: (path) => fileSystem.remove(path),
      // Un `rename` que no publica simula el fallo entre el temporal y el destino.
      rename: () => Promise.resolve(false),
    },
  })
  await assertRejects(() => cache.write("providers", "fake/models.json", encoder.encode("nuevo")))
  assertEquals(
    await fileSystem.readTextFile("/home/test/providers/providers/fake/models.json"),
    "viejo",
  )
  assertEquals(await cache.read("providers", "fake/models.json"), encoder.encode("viejo"))
  assertEquals(
    (await fileSystem.listFiles("/home/test/providers/providers/fake")).includes(
      "models.json.tmp.tmp",
    ),
    false,
  )
})

Deno.test("caché: cacheComponent publica llm.cache", async () => {
  const cache = store()
  const ctx = Context.create()
  await ctx.use(cacheComponent(cache)).await()
  try {
    assertEquals(ctx.get("llm.cache"), cache)
  } finally {
    await ctx.fiber.dispose()
  }
})
