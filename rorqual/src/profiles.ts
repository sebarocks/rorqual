/**
 * Lector de perfiles (M13.2).
 *
 * El lanzador no toca disco: pide el texto de `profiles/<name>/profile.json` por este puerto y lo
 * valida como dato. La implementación vive una sola vez, sobre el `SessionFileSystem` que la
 * plataforma ya entrega, y las raíces salen de `homeLayout` (D117): el perfil no puede caer en el
 * workspace ni en el modo local.
 *
 * El nombre es el de su directorio y se valida aquí además de en el lanzador: un nombre con
 * separadores construiría una ruta fuera de `profiles/`, y el puerto no acepta rutas del llamador.
 */
import { childPath, type PathStyle } from "./capabilities/paths.ts"
import { homeLayout, type HomeRoots } from "./home.ts"
import type { SessionFileSystem } from "./sessions.ts"

/** Nombre de perfil válido: minúsculas, sin separadores, hasta 64 caracteres. */
export const PROFILE_NAME = /^[a-z][a-z0-9_-]{0,63}$/

/** Archivo de declaración dentro del directorio del perfil (modelo, §4.2). */
const PROFILE_FILE = "profile.json"

/** ¿El valor puede ser nombre de perfil? */
export function isProfileName(value: unknown): value is string {
  return typeof value === "string" && PROFILE_NAME.test(value)
}

/** Directorio de un perfil bajo el home: `<config>/profiles/<name>`. */
export function profileDirectory(
  home: string | HomeRoots,
  name: string,
  pathStyle: PathStyle = "posix",
): string {
  return childPath(homeLayout(home, pathStyle).profiles, name, pathStyle)
}

/**
 * Archivo de declaración de un perfil: `<config>/profiles/<name>/profile.json`.
 *
 * No valida el nombre: el lector y la siembra lo comprueban antes, y quien construya una ruta con
 * un nombre ajeno a `PROFILE_NAME` se sale de `profiles/`.
 */
export function profileFilePath(
  home: string | HomeRoots,
  name: string,
  pathStyle: PathStyle = "posix",
): string {
  return childPath(profileDirectory(home, name, pathStyle), PROFILE_FILE, pathStyle)
}

/**
 * Texto de una declaración y nombres presentes en el home.
 *
 * `read` devuelve `undefined` si el perfil no existe —o si el nombre no es válido, para no leer una
 * ruta que el llamador construyó—; `list` devuelve los nombres ordenados y descarta lo que no es un
 * perfil: un archivo suelto o un directorio con un nombre imposible.
 */
export interface ProfileReader {
  read(name: string): Promise<string | undefined>
  list(): Promise<readonly string[]>
}

export interface ProfileReaderOptions {
  readonly fileSystem: SessionFileSystem
  /** Home del harness (directorio único o `HomeRoots` XDG); las raíces salen de `homeLayout`. */
  readonly home: string | HomeRoots
  /** Reglas de ruta del host. Por defecto `posix`. */
  readonly pathStyle?: PathStyle
}

/** Construye el lector sobre el home. */
export function profileReader(options: ProfileReaderOptions): ProfileReader {
  const style = options.pathStyle ?? "posix"
  const directory = homeLayout(options.home, style).profiles

  return {
    read(name) {
      if (!isProfileName(name)) return Promise.resolve(undefined)
      return options.fileSystem.readTextFile(profileFilePath(options.home, name, style))
    },
    async list() {
      const names = await options.fileSystem.listDirectories(directory)
      return names.filter(isProfileName).sort()
    },
  }
}

/** Declaración que un home nuevo recibe una sola vez: nombre de perfil y texto JSON. */
export interface SeededProfile {
  readonly name: string
  /** Texto de `profile.json`; se escribe tal cual y su esquema lo valida el lanzador al leerlo. */
  readonly declaration: string
}

export interface SeedProfilesOptions {
  readonly fileSystem: SessionFileSystem
  /** Home del harness (directorio único o `HomeRoots` XDG); las raíces salen de `homeLayout`. */
  readonly home: string | HomeRoots
  /** Reglas de ruta del host. Por defecto `posix`. */
  readonly pathStyle?: PathStyle
  readonly profiles: readonly SeededProfile[]
}

/**
 * Siembra las declaraciones de fábrica que falten bajo `<home>/profiles`.
 *
 * Es **idempotente y no destructiva**: una declaración existente no se toca —aunque el texto no
 * valide—, porque el home es de quien lo usa y la siembra es una comodidad, no una migración. Un
 * nombre inválido sí es un defecto de composición y falla antes de escribir nada de ese perfil.
 *
 * Devuelve los nombres que escribió, para que el llamador pueda probar la idempotencia sin leer el
 * filesystem por su cuenta.
 */
export async function seedProfiles(
  options: SeedProfilesOptions,
): Promise<readonly string[]> {
  const style = options.pathStyle ?? "posix"
  const written: string[] = []
  for (const seeded of options.profiles) {
    if (!isProfileName(seeded.name)) {
      throw new TypeError(`cannot seed an invalid profile name: "${seeded.name}"`)
    }
    const file = profileFilePath(options.home, seeded.name, style)
    const existing = await options.fileSystem.readTextFile(file)
    if (existing !== undefined) continue
    await options.fileSystem.ensureDirectory(profileDirectory(options.home, seeded.name, style))
    await options.fileSystem.appendTextFile(file, seeded.declaration)
    written.push(seeded.name)
  }
  return written
}
