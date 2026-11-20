/**
 * Home del harness (D117): dónde viven las sesiones, las extensiones y los perfiles.
 *
 * El home es una **convención del producto**, no del host: la plataforma solo entrega el mapa de
 * entorno y el estilo de rutas, y la resolución vive aquí para que los tres runtimes no tengan tres
 * copias de la misma precedencia. `RORQUAL_HOME` gana; después `HOME` y `USERPROFILE`, con
 * `.rorqual` como nombre bajo el directorio del usuario.
 *
 * Las raíces son datos: el entrypoint las pasa como puerto (`LauncherPorts.home`) y el lanzador
 * compone `<home>/sessions`. El modo local de D119 —`<workspace>/.rorqual`— es una excepción
 * declarada que mueve sesiones, extensiones y reglas, y **nunca** el perfil: reemplazar un workspace
 * no puede tocar lo que la persona declaró.
 *
 * Un `RORQUAL_HOME` relativo se resuelve contra el `cwd` del proceso. Un home ausente no cae en el
 * workspace: devuelve `undefined` y quien necesite una raíz falla cerrado nombrando `RORQUAL_HOME`.
 */
import { childPath, type PathStyle } from "./capabilities/paths.ts"

/** Nombre del directorio del home cuando el host solo ofrece el del usuario. */
export const HOME_DIRECTORY = ".rorqual"

/** Entrada de la resolución: el entorno del host y la base de un valor relativo. */
export interface HomeOptions {
  readonly environment: Readonly<Record<string, string | undefined>>
  /** `cwd` del host; solo se usa si `RORQUAL_HOME` es relativo. */
  readonly cwd: string
  /** Reglas de ruta del host. Por defecto `posix`. */
  readonly pathStyle?: PathStyle
}

/** Raíces del home: todo lo durable del harness, incluida la declaración de perfiles. */
export interface HomeLayout {
  readonly root: string
  readonly sessions: string
  readonly extensions: string
  readonly rules: string
  readonly profiles: string
  /** Archivo global de instrucciones que se lee antes que la cadena del proyecto. */
  readonly instructions: string
  /** Raíz de skills del usuario (M24); el proyecto las busca en el workspace. */
  readonly skills: string
}

/**
 * Raíces del modo local (D119): lo declarado por la persona sigue en el home.
 *
 * `skills` tampoco se hereda: en modo local la raíz de proyecto ya es `<workspace>/.rorqual/skills`,
 * y publicarla otra vez como raíz de usuario sería el mismo directorio leído dos veces.
 */
export type LocalLayout = Omit<HomeLayout, "profiles" | "instructions" | "skills">

/**
 * Resuelve el home del harness.
 *
 * `RORQUAL_HOME` manda, absoluto o relativo al `cwd`; si falta, el directorio del usuario (`HOME` o,
 * en Windows, `USERPROFILE`) más `.rorqual`. Un valor vacío o en blanco cuenta como ausente, igual
 * que un home que el host no ofrece: la respuesta es `undefined`, nunca una ruta inventada.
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
 * Raíces de skills del usuario, en orden de precedencia (M24).
 *
 * Son dato del despliegue: el harness no inventa rutas del host (D117). El primer elemento es el
 * home del harness y el segundo la convención cross-client de `.agents`.
 */
export function userSkillsRoots(options: {
  readonly home?: string
  readonly userDirectory?: string
  readonly pathStyle?: PathStyle
}): readonly string[] {
  const style = options.pathStyle ?? "posix"
  const roots: string[] = []
  if (options.home !== undefined && options.home.length > 0) {
    roots.push(homeLayout(options.home, style).skills)
  }
  if (options.userDirectory !== undefined && options.userDirectory.length > 0) {
    const agents = childPath(trimSeparators(options.userDirectory), ".agents", style)
    roots.push(childPath(agents, "skills", style))
  }
  return roots
}

/** Compone las raíces del home a partir de su directorio. */
export function homeLayout(root: string, pathStyle: PathStyle = "posix"): HomeLayout {
  const base = trimSeparators(root)
  return {
    root: base,
    sessions: childPath(base, "sessions", pathStyle),
    extensions: childPath(base, "extensions", pathStyle),
    rules: childPath(base, "rules", pathStyle),
    profiles: childPath(base, "profiles", pathStyle),
    instructions: childPath(base, "AGENTS.md", pathStyle),
    skills: childPath(base, "skills", pathStyle),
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
