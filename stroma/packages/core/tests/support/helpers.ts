import type { Cleanup, Context, EffectIterator } from "@stroma/core"

/** Promesa liberable manualmente, para observar estados intermedios sin depender de timers. */
export interface Deferred<T = void> {
  readonly promise: Promise<T>
  resolve(value: T): void
  reject(reason: unknown): void
}

export function deferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** Iterador canónico de efectos a partir de inversos ya construidos. */
export function effects(...cleanups: Cleanup[]): EffectIterator {
  return (async function* () {
    for (const cleanup of cleanups) yield cleanup
  })()
}

/** Lee una key por el acceso mediado saltándose el tipado, para probar confinamiento. */
export function mediated(ctx: Context, name: string): unknown {
  return (ctx as unknown as Record<string, unknown>)[name]
}

/** Escribe una key por el acceso mediado saltándose el tipado, para probar confinamiento. */
export function mediatedSet(ctx: Context, name: string, value: unknown): void {
  ;(ctx as unknown as Record<string, unknown>)[name] = value
}
