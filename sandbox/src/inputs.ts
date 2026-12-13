/**
 * Validación de las entradas que un backend convierte en `argv` (interno del paquete).
 *
 * Un binario, un `cwd` o una raíz escribible terminan en la línea de comandos de un proceso del
 * sistema (o en la política JSON de MXC), así que la frontera se comprueba una vez y la comparten
 * todos los backends: dos copias de la misma validación acabarían divergiendo.
 */

/**
 * Valida el binario del backend: no vacío, sin NUL y con ruta relativa permitida.
 *
 * Una ruta sin separador se busca en el `PATH` del host, que es lo que el puerto de procesos
 * conoce; el paquete no resuelve binarios por su cuenta.
 */
export function readBinary(value: unknown, fallback: string, label: string): string {
  if (value === undefined) return fallback
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${label} must be a non-empty string`)
  }
  if (value.includes("\0")) throw new TypeError(`${label} cannot contain a NUL byte`)
  return value
}

/** Valida una ruta POSIX que el backend recibe como argumento: absoluta, no vacía y sin NUL. */
export function readAbsolutePath(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${label} must be a non-empty string`)
  }
  if (value.includes("\0")) throw new TypeError(`${label} cannot contain a NUL byte`)
  if (!value.startsWith("/")) throw new TypeError(`${label} must be absolute: ${value}`)
  return value
}

/**
 * Raíces escribibles de un perfil POSIX.
 *
 * Una raíz `/` haría escribible el sistema entero y el reporte seguiría diciendo `full`: es un
 * defecto de la política, no un caso raro. Se deduplican en orden de declaración para no repetir
 * mounts.
 */
export function readWritableRoots(
  roots: readonly string[],
  backend: string,
): readonly string[] {
  if (!Array.isArray(roots) || roots.length === 0) {
    throw new TypeError(`${backend} workspace-write requires at least one writable root`)
  }
  const seen = new Set<string>()
  for (const value of roots) {
    const root = readAbsolutePath(value, "writable root")
    if (root === "/") {
      throw new TypeError(
        `${backend} cannot confine a writable root of "/": all writes would be allowed`,
      )
    }
    seen.add(root)
  }
  return [...seen]
}

/** Patrón de prefijo verbatim de Windows para una unidad local (`\\?\C:\…`). */
const WIN32_VERBATIM_DRIVE = /^\\\\\?\\(?=[A-Za-z]:[\\/])/

/** Patrón de ruta absoluta local con letra de unidad (`C:\…` o `C:/…`). */
const WIN32_DRIVE_ABSOLUTE = /^([A-Za-z]):[\\/]/

/** Patrón de raíz de volumen normalizada (`C:\`). */
const WIN32_VOLUME_ROOT = /^[A-Za-z]:\\$/

/**
 * Valida y normaliza una ruta absoluta local de Windows (`C:\…`).
 *
 * Acepta rutas con letra de unidad (incluyendo el prefijo verbatim `\\?\C:\…` que algunas APIs de
 * canonicalización devuelven), normaliza `/` a `\`, colapsa `.` y `..` dentro del volumen y
 * rechaza rutas UNC (`\\server\share`), de WSL (`\\wsl.localhost\…`), de dispositivo (`\\.\…`),
 * relativas a unidad (`C:foo`) o sin letra de unidad (`\foo`, `/foo`).
 */
export function readWin32AbsolutePath(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${label} must be a non-empty string`)
  }
  if (value.includes("\0")) throw new TypeError(`${label} cannot contain a NUL byte`)
  const stripped = value.replace(WIN32_VERBATIM_DRIVE, "")
  if (stripped.startsWith("\\\\") || stripped.startsWith("//")) {
    throw new TypeError(
      `${label} cannot be a UNC, WSL, or device path (ProcessContainer only confines local NTFS drives): ${value}`,
    )
  }
  const match = WIN32_DRIVE_ABSOLUTE.exec(stripped)
  if (match === null) {
    throw new TypeError(`${label} must be an absolute local Windows drive path: ${value}`)
  }
  const drive = match[1].toUpperCase()
  const rest = stripped.slice(2)
  const segments: string[] = []
  for (const segment of rest.split(/[\\/]+/)) {
    if (segment === "" || segment === ".") continue
    if (segment === "..") {
      segments.pop()
      continue
    }
    segments.push(segment)
  }
  return segments.length === 0 ? `${drive}:\\` : `${drive}:\\${segments.join("\\")}`
}

/** ¿La ruta normalizada de Windows es una raíz de volumen (`C:\`)? */
export function isWin32VolumeRoot(normalizedPath: string): boolean {
  return WIN32_VOLUME_ROOT.test(normalizedPath)
}

/**
 * Comprueba contención por segmento entre dos rutas locales de Windows, insensible a mayúsculas.
 *
 * `C:\repo2` no está dentro de `C:\repo`; `C:\Repo\sub` sí está dentro de `c:\repo`.
 */
export function isWin32PathInside(parent: string, candidate: string): boolean {
  const base = readWin32AbsolutePath(parent, "parent path").toLowerCase()
  const target = readWin32AbsolutePath(candidate, "candidate path").toLowerCase()
  if (target === base) return true
  const prefix = base.endsWith("\\") ? base : `${base}\\`
  return target.startsWith(prefix)
}

/**
 * Raíces escribibles de un perfil Windows (MXC).
 *
 * Rechaza raíces de volumen (`C:\`, `C:/`, `\\?\C:\`, `C:\repo\..`): conceder escritura sobre la
 * unidad entera anularía el sandbox, igual que `/` en POSIX. Deduplica sin distinguir mayúsculas
 * conservando el orden de declaración.
 */
export function readWin32WritableRoots(
  roots: readonly string[],
  backend: string,
): readonly string[] {
  if (!Array.isArray(roots) || roots.length === 0) {
    throw new TypeError(`${backend} workspace-write requires at least one writable root`)
  }
  const seen = new Set<string>()
  const result: string[] = []
  for (const value of roots) {
    const root = readWin32AbsolutePath(value, "writable root")
    if (isWin32VolumeRoot(root)) {
      throw new TypeError(
        `${backend} cannot confine a volume root "${root}": all writes on the drive would be allowed`,
      )
    }
    const key = root.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(root)
  }
  return result
}

/**
 * Raíces de solo lectura de un perfil Windows (MXC): absolutas locales, sin raíces de volumen ni
 * duplicados.
 */
export function readWin32ReadOnlyRoots(
  roots: readonly string[] | undefined,
  backend: string,
): readonly string[] {
  if (roots === undefined || roots.length === 0) return []
  if (!Array.isArray(roots)) {
    throw new TypeError(`${backend} readonlyPaths must be an array of strings`)
  }
  const seen = new Set<string>()
  const result: string[] = []
  for (const value of roots) {
    const root = readWin32AbsolutePath(value, "read-only root")
    if (isWin32VolumeRoot(root)) {
      throw new TypeError(`${backend} cannot add a volume root "${root}" to readonlyPaths`)
    }
    const key = root.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(root)
  }
  return result
}
