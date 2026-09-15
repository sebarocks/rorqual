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

/** Describe un valor para un mensaje de error sin arriesgar un `toString` que lance. */
export function describe(value: unknown): string {
  if (value === null) return "null"
  const type = typeof value
  if (type === "string") return JSON.stringify(value)
  if (type === "object" || type === "function") return Object.prototype.toString.call(value)
  return String(value)
}
