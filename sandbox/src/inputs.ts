/**
 * Validación de las entradas que un backend convierte en `argv` (interno del paquete).
 *
 * Un binario, un `cwd` o una raíz escribible terminan en la línea de comandos de un proceso del
 * sistema, así que la frontera se comprueba una vez y la comparten todos los backends: dos copias de
 * la misma validación acabarían divergiendo.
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

/** Valida una ruta que el backend recibe como argumento: absoluta, no vacía y sin NUL. */
export function readAbsolutePath(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${label} must be a non-empty string`)
  }
  if (value.includes("\0")) throw new TypeError(`${label} cannot contain a NUL byte`)
  if (!value.startsWith("/")) throw new TypeError(`${label} must be absolute: ${value}`)
  return value
}

/**
 * Raíces escribibles del perfil.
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
