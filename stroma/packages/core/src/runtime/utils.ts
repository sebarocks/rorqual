/** Un valor que puede entregarse de forma sincrónica o asincrónica. */
export type MaybePromise<T> = T | Promise<T>

export function isNullable(value: unknown): value is null | undefined {
  return value === null || value === undefined
}

export function isObject(value: unknown): value is object {
  return (typeof value === "object" && value !== null) || typeof value === "function"
}

export function isThenable(value: unknown): value is PromiseLike<unknown> {
  return isObject(value) && typeof (value as PromiseLike<unknown>).then === "function"
}

export function isIterable<T = unknown>(value: unknown): value is Iterable<T> {
  return isObject(value) && Symbol.iterator in value
}

export function isAsyncIterable<T = unknown>(value: unknown): value is AsyncIterable<T> {
  return isObject(value) && Symbol.asyncIterator in value
}

/**
 * Igualdad estructural para comparar configuraciones de componentes.
 *
 * Primitivos por `Object.is`, arrays elemento a elemento y objetos planos por clave. Cualquier
 * otro objeto (funciones, instancias de clase, `Map`, `Set`) se compara por referencia: una
 * configuración que contenga esos valores solo se considera igual si es el mismo objeto.
 */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false
  const arrayA = Array.isArray(a)
  const arrayB = Array.isArray(b)
  if (arrayA !== arrayB) return false
  if (arrayA && arrayB) {
    if (a.length !== b.length) return false
    return a.every((value, index) => deepEqual(value, b[index]))
  }
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  return keysA.every((key) =>
    deepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])
  )
}

/** Describe un valor para un mensaje de error sin arriesgar un `toString` que lance. */
export function describe(value: unknown): string {
  if (value === null) return "null"
  const type = typeof value
  if (type === "string") return JSON.stringify(value)
  if (type === "object" || type === "function") return Object.prototype.toString.call(value)
  return String(value)
}
