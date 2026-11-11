/**
 * Pruebas de M13.2: el lector de perfiles del home.
 *
 * El puerto trabaja sobre el `SessionFileSystem` y las raíces de `homeLayout`, así que se prueba con
 * el filesystem en memoria: lo que se fija es que lee `profiles/<name>/profile.json`, que lista solo
 * directorios con nombre válido y que un nombre con separadores no construye una ruta.
 */
import { assertEquals, assertRejects } from "@std/assert"
import {
  isProfileName,
  PROFILE_NAME,
  profileFilePath,
  profileReader,
  seedProfiles,
} from "../mod.ts"
import { MemorySessionFileSystem } from "./support/harness.ts"

const HOME = "/home/ana/.rorqual"

async function withProfiles(
  entries: Readonly<Record<string, string>>,
): Promise<MemorySessionFileSystem> {
  const fileSystem = new MemorySessionFileSystem()
  for (const [name, text] of Object.entries(entries)) {
    await fileSystem.appendTextFile(`${HOME}/profiles/${name}/profile.json`, text)
  }
  return fileSystem
}

Deno.test("profiles: lee la declaración por nombre", async () => {
  const fileSystem = await withProfiles({ dev: '{"v":1}' })
  const reader = profileReader({ fileSystem, home: HOME })
  assertEquals(await reader.read("dev"), '{"v":1}')
})

Deno.test("profiles: un perfil ausente o un nombre inválido no lee nada", async () => {
  const fileSystem = await withProfiles({ dev: '{"v":1}' })
  const reader = profileReader({ fileSystem, home: HOME })
  assertEquals(await reader.read("prod"), undefined)
  assertEquals(await reader.read("../dev"), undefined)
  assertEquals(await reader.read("Dev"), undefined)
  assertEquals(await reader.read(""), undefined)
})

Deno.test("profiles: lista solo directorios con nombre válido, ordenados", async () => {
  const fileSystem = await withProfiles({ prod: "{}", dev: "{}", "Nope": "{}" })
  await fileSystem.appendTextFile(`${HOME}/profiles/suelto.txt`, "no soy un perfil")
  const reader = profileReader({ fileSystem, home: HOME })
  assertEquals(await reader.list(), ["dev", "prod"])
})

Deno.test("profiles: sin directorio de perfiles la lista es vacía", async () => {
  const reader = profileReader({ fileSystem: new MemorySessionFileSystem(), home: HOME })
  assertEquals(await reader.list(), [])
  assertEquals(await reader.read("dev"), undefined)
})

Deno.test("profiles: el patrón de nombre rechaza separadores y mayúsculas", () => {
  assertEquals(isProfileName("dev"), true)
  assertEquals(isProfileName("equipo-2"), true)
  assertEquals(isProfileName("a_b"), true)
  assertEquals(isProfileName("Dev"), false)
  assertEquals(isProfileName("a/b"), false)
  assertEquals(isProfileName("a".repeat(65)), false)
  assertEquals(isProfileName(7), false)
  assertEquals(PROFILE_NAME.test("x"), true)
})

Deno.test("profiles: la ruta de la declaración cuelga de profiles/<name>", () => {
  assertEquals(profileFilePath(HOME, "dev"), `${HOME}/profiles/dev/profile.json`)
  assertEquals(profileFilePath("/", "dev"), "/profiles/dev/profile.json")
})

Deno.test("profiles: la siembra escribe solo lo que falta y devuelve los nombres", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const first = await seedProfiles({
    fileSystem,
    home: HOME,
    profiles: [{ name: "dev", declaration: '{"v":1}\n' }],
  })
  assertEquals(first, ["dev"])
  assertEquals(await fileSystem.readTextFile(`${HOME}/profiles/dev/profile.json`), '{"v":1}\n')

  // La segunda pasada no reescribe ni duplica: devuelve la lista vacía.
  const second = await seedProfiles({
    fileSystem,
    home: HOME,
    profiles: [{ name: "dev", declaration: '{"v":1}\n' }],
  })
  assertEquals(second, [])
  assertEquals(await fileSystem.readTextFile(`${HOME}/profiles/dev/profile.json`), '{"v":1}\n')
})

Deno.test("profiles: una declaración existente no se pisa aunque no valide", async () => {
  const fileSystem = new MemorySessionFileSystem()
  await fileSystem.appendTextFile(`${HOME}/profiles/dev/profile.json`, "{ roto")
  const written = await seedProfiles({
    fileSystem,
    home: HOME,
    profiles: [{ name: "dev", declaration: '{"v":1}\n' }],
  })
  assertEquals(written, [])
  assertEquals(await fileSystem.readTextFile(`${HOME}/profiles/dev/profile.json`), "{ roto")
})

Deno.test("profiles: la siembra crea el directorio del perfil", async () => {
  const ensured: string[] = []
  class RecordingFileSystem extends MemorySessionFileSystem {
    override ensureDirectory(path: string): Promise<void> {
      ensured.push(path)
      return super.ensureDirectory(path)
    }
  }
  await seedProfiles({
    fileSystem: new RecordingFileSystem(),
    home: HOME,
    profiles: [{ name: "dev", declaration: "{}" }],
  })
  assertEquals(ensured, [`${HOME}/profiles/dev`])
})

Deno.test("profiles: un nombre inválido no se siembra", async () => {
  await assertRejects(
    () =>
      seedProfiles({
        fileSystem: new MemorySessionFileSystem(),
        home: HOME,
        profiles: [{ name: "../dev", declaration: "{}" }],
      }),
    TypeError,
  )
})
