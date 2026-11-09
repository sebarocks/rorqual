/**
 * Pruebas de M13.2: el lector de perfiles del home.
 *
 * El puerto trabaja sobre el `SessionFileSystem` y las raíces de `homeLayout`, así que se prueba con
 * el filesystem en memoria: lo que se fija es que lee `profiles/<name>/profile.json`, que lista solo
 * directorios con nombre válido y que un nombre con separadores no construye una ruta.
 */
import { assertEquals } from "@std/assert"
import { isProfileName, PROFILE_NAME, profileReader } from "../mod.ts"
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
