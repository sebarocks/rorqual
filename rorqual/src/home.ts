/**
 * Home del harness según XDG Base Directory (D117, D319): dónde viven la configuración, los datos
 * duraderos y la caché de Rorqual.
 *
 * El home es una **convención del producto**, no del host: la plataforma solo entrega el mapa de
 * entorno y el estilo de rutas, y la resolución vive aquí para que los tres runtimes compartan la
 * misma precedencia:
 *
 * 1. `RORQUAL_HOME` (absoluto o relativo al `cwd`) prevalece sobre las cuatro raíces y las apunta
 *    al mismo directorio.
 * 2. En POSIX (`pathStyle: "posix"`), XDG Base Directory:
 *    - `config`: `$XDG_CONFIG_HOME/rorqual` o `~/.config/rorqual`
 *    - `data`: `$XDG_DATA_HOME/rorqual` o `~/.local/share/rorqual`
 *    - `cache`: `$XDG_CACHE_HOME/rorqual` o `~/.cache/rorqual`
 *    - `state`: `$XDG_STATE_HOME/rorqual` o `~/.local/state/rorqual`
 * 3. En Windows (`pathStyle: "win32"`):
 *    - `config`: `%APPDATA%\rorqual` (o `%USERPROFILE%\AppData\Roaming\rorqual`)
 *    - `data`: `%LOCALAPPDATA%\rorqual` (o `%USERPROFILE%\AppData\Local\rorqual`)
 *    - `cache`: `%LOCALAPPDATA%\rorqual\cache`
 *    - `state`: `%LOCALAPPDATA%\rorqual\state`
 *
 * Si existe un home heredado `~/.rorqual` y las raíces XDG aún no están pobladas, el arnés lo
 * adopta con aviso visible sin mover archivos en el arranque; la migración es explícita
 * (`migrateHome` / `rorqual migrate-home`). El modo local de D119 (`<workspace>/.rorqual`) sigue
 * moviendo sesiones, extensiones y reglas sin tocar los perfiles.
 */
import { childPath, type PathStyle } from "./capabilities/paths.ts"

/** Nombre del directorio heredado (`~/.rorqual`) y del modo local (`<workspace>/.rorqual`). */
export const HOME_DIRECTORY = ".rorqual"

/** Nombre del subdirectorio de aplicación bajo las raíces XDG / AppData (D319). */
export const APP_DIRECTORY = "rorqual"

/** Origen de las raíces resueltas del home. */
export type HomeRootsSource = "override" | "xdg" | "legacy"

/** Las cuatro raíces XDG del home del harness (D319). */
export interface HomeRoots {
  /** Perfiles, credenciales, `providers.json`, `web-search.json` y `AGENTS.md`. */
  readonly config: string
  /** Sesiones, extensiones, reglas y skills. */
  readonly data: string
  /** Snapshots de catálogo de proveedores (`llm.cache`). */
  readonly cache: string
  /** Reservada para estado efímero entre arranques. */
  readonly state: string
  readonly source: HomeRootsSource
  /** Ruta heredada `~/.rorqual` cuando el host conoce el directorio del usuario. */
  readonly legacy?: string
}

/** Entrada de la resolución: el entorno del host y la base de un valor relativo. */
export interface HomeOptions {
  readonly environment: Readonly<Record<string, string | undefined>>
  /** `cwd` del host; solo se usa si `RORQUAL_HOME` es relativo. */
  readonly cwd: string
  /** Reglas de ruta del host. Por defecto `posix`. */
  readonly pathStyle?: PathStyle
}

/** Raíces del home: todo lo durable del harness, repartido entre config, data y cache (D319). */
export interface HomeLayout {
  /** Raíz principal histórica (coincide con `data`; igual a `config` cuando todas comparten raíz). */
  readonly root: string
  readonly config: string
  readonly data: string
  readonly cache: string
  readonly state: string
  readonly sessions: string
  readonly extensions: string
  readonly rules: string
  readonly profiles: string
  /** Archivo global de instrucciones que se lee antes que la cadena del proyecto. */
  readonly instructions: string
  /** Almacén de credenciales del home (`credentials.json`). */
  readonly credentials: string
  /** Declaración de rutas de proveedores (`providers.json`). */
  readonly providers: string
  /** Preferencias de búsqueda web (`web-search.json`). */
  readonly webSearch: string
  /** Raíz de skills del usuario (M24); el proyecto las busca en el workspace. */
  readonly skills: string
}

/**
 * Raíces del modo local (D119): lo declarado por la persona sigue en el home.
 *
 * `skills` tampoco se hereda: en modo local la raíz de proyecto ya es `<workspace>/.rorqual/skills`,
 * y publicarla otra vez como raíz de usuario sería el mismo directorio leído dos veces.
 */
export type LocalLayout = Pick<HomeLayout, "root" | "sessions" | "extensions" | "rules">

/** Construye un `HomeRoots` con las cuatro raíces apuntando al mismo directorio. */
export function singleHomeRoots(
  root: string,
  source: "override" | "legacy" = "override",
  legacy?: string,
): HomeRoots {
  const base = trimSeparators(root)
  return {
    config: base,
    data: base,
    cache: base,
    state: base,
    source,
    ...(legacy === undefined ? {} : { legacy: trimSeparators(legacy) }),
  }
}

/**
 * Resuelve las cuatro raíces XDG del home del harness (D319).
 *
 * `RORQUAL_HOME` prevalece y apunta las cuatro raíces al mismo directorio. Sin él, se aplican las
 * reglas XDG en POSIX (`XDG_*_HOME` solo si son absolutas, según la especificación) y
 * `%APPDATA%`/`%LOCALAPPDATA%` en Windows. Si faltan todas las convenciones del host, devuelve
 * `undefined` sin inventar una ruta en el workspace.
 */
export function resolveHomeRoots(options: HomeOptions): HomeRoots | undefined {
  const style = options.pathStyle ?? "posix"
  const explicit = readEnvironment(options.environment, "RORQUAL_HOME")
  if (explicit !== undefined) {
    const resolved = isAbsolutePath(explicit, style)
      ? trimSeparators(explicit)
      : childPath(trimSeparators(options.cwd), explicit, style)
    return singleHomeRoots(resolved, "override")
  }

  if (style === "win32") {
    const user = readEnvironment(options.environment, "USERPROFILE") ??
      readEnvironment(options.environment, "HOME")
    const roaming = readAbsoluteEnvironment(options.environment, "APPDATA", "win32") ??
      (user === undefined
        ? undefined
        : childPath(childPath(trimSeparators(user), "AppData", "win32"), "Roaming", "win32"))
    const local = readAbsoluteEnvironment(options.environment, "LOCALAPPDATA", "win32") ??
      (user === undefined
        ? undefined
        : childPath(childPath(trimSeparators(user), "AppData", "win32"), "Local", "win32"))
    if (roaming === undefined || local === undefined) return undefined
    const config = childPath(roaming, APP_DIRECTORY, "win32")
    const data = childPath(local, APP_DIRECTORY, "win32")
    const cache = childPath(data, "cache", "win32")
    const state = childPath(data, "state", "win32")
    const legacy = user === undefined
      ? undefined
      : childPath(trimSeparators(user), HOME_DIRECTORY, "win32")
    return {
      config,
      data,
      cache,
      state,
      source: "xdg",
      ...(legacy === undefined ? {} : { legacy }),
    }
  }

  const user = readEnvironment(options.environment, "HOME") ??
    readEnvironment(options.environment, "USERPROFILE")
  const userBase = user === undefined ? undefined : trimSeparators(user)
  const configBase = readAbsoluteEnvironment(options.environment, "XDG_CONFIG_HOME", "posix") ??
    (userBase === undefined ? undefined : childPath(userBase, ".config", "posix"))
  const dataBase = readAbsoluteEnvironment(options.environment, "XDG_DATA_HOME", "posix") ??
    (userBase === undefined
      ? undefined
      : childPath(childPath(userBase, ".local", "posix"), "share", "posix"))
  const cacheBase = readAbsoluteEnvironment(options.environment, "XDG_CACHE_HOME", "posix") ??
    (userBase === undefined ? undefined : childPath(userBase, ".cache", "posix"))
  const stateBase = readAbsoluteEnvironment(options.environment, "XDG_STATE_HOME", "posix") ??
    (userBase === undefined
      ? undefined
      : childPath(childPath(userBase, ".local", "posix"), "state", "posix"))
  if (
    configBase === undefined || dataBase === undefined || cacheBase === undefined ||
    stateBase === undefined
  ) {
    return undefined
  }
  const legacy = userBase === undefined ? undefined : childPath(userBase, HOME_DIRECTORY, "posix")
  return {
    config: childPath(configBase, APP_DIRECTORY, "posix"),
    data: childPath(dataBase, APP_DIRECTORY, "posix"),
    cache: childPath(cacheBase, APP_DIRECTORY, "posix"),
    state: childPath(stateBase, APP_DIRECTORY, "posix"),
    source: "xdg",
    ...(legacy === undefined ? {} : { legacy }),
  }
}

/**
 * Resuelve el directorio único heredado del home (`RORQUAL_HOME` o `<user>/.rorqual`).
 *
 * Se conserva como respaldo para consumidores que trabajan con un solo directorio; los arneses
 * CLI usan `resolveHomeRoots` (D319).
 */
export function resolveHome(options: HomeOptions): string | undefined {
  const style = options.pathStyle ?? "posix"
  const explicit = readEnvironment(options.environment, "RORQUAL_HOME")
  if (explicit !== undefined) {
    return isAbsolutePath(explicit, style)
      ? trimSeparators(explicit)
      : childPath(trimSeparators(options.cwd), explicit, style)
  }
  const user = readEnvironment(options.environment, "HOME") ??
    readEnvironment(options.environment, "USERPROFILE")
  if (user === undefined) return undefined
  return childPath(trimSeparators(user), HOME_DIRECTORY, style)
}

/** Entrada de la resolución del directorio del usuario: solo el entorno. */
export interface UserDirectoryOptions {
  readonly environment: Readonly<Record<string, string | undefined>>
  readonly pathStyle?: PathStyle
}

/**
 * Directorio del usuario, que es la base de la convención cross-client `<user>/.agents/skills`.
 *
 * No es el home del harness: con `RORQUAL_HOME` apuntando a otro sitio, `~/.agents` sigue siendo el
 * del usuario. Un host sin `HOME` ni `USERPROFILE` devuelve `undefined` en vez de inventar la ruta.
 */
export function resolveUserDirectory(options: UserDirectoryOptions): string | undefined {
  const user = readEnvironment(options.environment, "HOME") ??
    readEnvironment(options.environment, "USERPROFILE")
  if (user === undefined) return undefined
  return trimSeparators(user)
}

/**
 * Raíces de skills del usuario, en orden de precedencia (M24, D319).
 *
 * Son dato del despliegue: el harness no inventa rutas del host (D117). El primer elemento es la
 * raíz de datos del harness (`<data>/skills`) y el segundo la convención cross-client de `.agents`.
 */
export function userSkillsRoots(options: {
  readonly home?: string | HomeRoots
  readonly userDirectory?: string
  readonly pathStyle?: PathStyle
}): readonly string[] {
  const style = options.pathStyle ?? "posix"
  const roots: string[] = []
  if (options.home !== undefined && (typeof options.home !== "string" || options.home.length > 0)) {
    roots.push(homeLayout(options.home, style).skills)
  }
  if (options.userDirectory !== undefined && options.userDirectory.length > 0) {
    const agents = childPath(trimSeparators(options.userDirectory), ".agents", style)
    roots.push(childPath(agents, "skills", style))
  }
  return roots
}

/**
 * Compone las raíces del home a partir de un directorio único o de unas `HomeRoots` XDG (D319).
 *
 * Un `string` apunta `config`, `data`, `cache` y `state` al mismo directorio (compatible con
 * `RORQUAL_HOME`, el home heredado `~/.rorqual` y las pruebas con directorio temporal).
 */
export function homeLayout(
  root: string | HomeRoots,
  pathStyle: PathStyle = "posix",
): HomeLayout {
  const roots = typeof root === "string" ? singleHomeRoots(root) : {
    config: trimSeparators(root.config),
    data: trimSeparators(root.data),
    cache: trimSeparators(root.cache),
    state: trimSeparators(root.state),
  }
  return {
    root: roots.data,
    config: roots.config,
    data: roots.data,
    cache: roots.cache,
    state: roots.state,
    sessions: childPath(roots.data, "sessions", pathStyle),
    extensions: childPath(roots.data, "extensions", pathStyle),
    rules: childPath(roots.data, "rules", pathStyle),
    profiles: childPath(roots.config, "profiles", pathStyle),
    instructions: childPath(roots.config, "AGENTS.md", pathStyle),
    credentials: childPath(roots.config, "credentials.json", pathStyle),
    providers: childPath(roots.config, "providers.json", pathStyle),
    webSearch: childPath(roots.config, "web-search.json", pathStyle),
    skills: childPath(roots.data, "skills", pathStyle),
  }
}

/**
 * Compone las raíces del modo local.
 *
 * No devuelve `profiles`: el perfil vive en el home y el modo local no lo mueve (D119). Un
 * despliegue que use este layout y además perfiles compone la rama del perfil con `homeLayout`.
 */
export function localLayout(workspace: string, pathStyle: PathStyle = "posix"): LocalLayout {
  const base = childPath(trimSeparators(workspace), HOME_DIRECTORY, pathStyle)
  return {
    root: base,
    sessions: childPath(base, "sessions", pathStyle),
    extensions: childPath(base, "extensions", pathStyle),
    rules: childPath(base, "rules", pathStyle),
  }
}

function readEnvironment(
  environment: Readonly<Record<string, string | undefined>>,
  name: string,
): string | undefined {
  const value = environment[name]
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed.length === 0 ? undefined : trimmed
}

function readAbsoluteEnvironment(
  environment: Readonly<Record<string, string | undefined>>,
  name: string,
  style: PathStyle,
): string | undefined {
  const value = readEnvironment(environment, name)
  if (value === undefined || !isAbsolutePath(value, style)) return undefined
  return trimSeparators(value)
}

/** Quita separadores finales; conserva la raíz (`/`, `C:\`) y colapsa una ruta vacía. */
function trimSeparators(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "")
  if (trimmed.length === 0) return path.startsWith("\\") ? "\\" : "/"
  if (/^[A-Za-z]:$/.test(trimmed)) return `${trimmed}${path.includes("\\") ? "\\" : "/"}`
  return trimmed
}

function isAbsolutePath(path: string, style: PathStyle): boolean {
  if (style === "win32") {
    return /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\\\") || path.startsWith("/")
  }
  return path.startsWith("/")
}
