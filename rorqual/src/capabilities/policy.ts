/**
 * Piezas compartidas de la política viva (entrega 6.5).
 *
 * Cada capacidad acota sus operaciones con una configuración que se valida al construir el provider
 * (D88) y que, desde la 6.5, puede actualizarse **sin recargar la fiber**: el parche se valida con
 * las mismas reglas y sustituye el estado vivo de esa sesión, así que la operación siguiente ya lo
 * ve. El estado vive en cada `apply` y no en la construcción del provider: el store reutiliza el
 * mismo `Component` para todas las sesiones de una composición, de modo que un estado capturado al
 * construir se compartiría entre sesiones.
 *
 * Aquí viven dos reglas que las cuatro capacidades comparten para no inventar variantes:
 *
 * - `readPolicyPatch` rechaza cualquier clave que no esté declarada como política. Un cambio de
 *   identidad o de proveedor —el puerto de red, el runner, el filesystem, el generador de ids—
 *   exige recomponer, y fingirlo como actualización viva dejaría a la capacidad con dos verdades.
 * - Los validadores de límites son los mismos que usan las opciones del provider, así que un
 *   `update` no puede aceptar un valor que el montaje habría rechazado.
 */

/**
 * Valida la forma de un parche de política y rechaza las claves que no son de política.
 *
 * El valor de cada clave lo valida quien llama, que es quien conoce el tipo; este guardia solo
 * comprueba que el parche es un objeto y que sus claves están declaradas.
 */
export function readPolicyPatch<T extends object>(
  service: string,
  patch: unknown,
  allowed: readonly (keyof T & string)[],
): Partial<T> {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch)) {
    throw new TypeError(`${service}.update requires a policy object`)
  }
  for (const key of Object.keys(patch)) {
    if (!allowed.includes(key as keyof T & string)) {
      throw new TypeError(
        `${service}.update does not accept "${key}": identity and provider changes require recomposition`,
      )
    }
  }
  return patch as Partial<T>
}

/** Lista de cadenas no vacías, congelada. La usan las opciones de montaje de `shell` y `web`. */
export function stringList(value: unknown, field: string): readonly string[] {
  if (!Array.isArray(value)) throw new TypeError(`${field} must be an array of strings`)
  return Object.freeze(value.map((entry) => {
    if (typeof entry !== "string" || entry.length === 0) {
      throw new Error(`${field} must be non-empty strings`)
    }
    if (entry.includes("\0")) throw new TypeError(`${field} must not contain NUL bytes`)
    return entry
  }))
}

/** Entero positivo, con el mismo error que las opciones del provider. */
export function positiveInteger(value: unknown, field: string): number {
  if (!Number.isInteger(value) || (value as number) < 1) {
    throw new RangeError(`${field} must be a positive integer`)
  }
  return value as number
}

/** Entero no negativo, con el mismo error que las opciones del provider. */
export function nonNegativeInteger(value: unknown, field: string): number {
  if (!Number.isInteger(value) || (value as number) < 0) {
    throw new RangeError(`${field} must be a non-negative integer`)
  }
  return value as number
}
