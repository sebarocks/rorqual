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
import { homeLayout } from "./home.ts"
import type { SessionFileSystem } from "./sessions.ts"

/** Nombre de perfil válido: minúsculas, sin separadores, hasta 64 caracteres. */
export const PROFILE_NAME = /^[a-z][a-z0-9_-]{0,63}$/

/** Archivo de declaración dentro del directorio del perfil (modelo, §4.2). */
const PROFILE_FILE = "profile.json"

/** ¿El valor puede ser nombre de perfil? */
export function isProfileName(value: unknown): value is string {
  return typeof value === "string" && PROFILE_NAME.test(value)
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
  /** Home del harness, ya absoluto; las raíces salen de `homeLayout`. */
  readonly home: string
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
      const file = childPath(childPath(directory, name, style), PROFILE_FILE, style)
      return options.fileSystem.readTextFile(file)
    },
    async list() {
      const names = await options.fileSystem.listDirectories(directory)
      return names.filter(isProfileName).sort()
    },
  }
}
