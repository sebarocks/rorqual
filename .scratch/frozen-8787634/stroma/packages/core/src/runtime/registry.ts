import { ErrorCode, StromaError } from "./errors.ts"
import { type Fiber, FiberState } from "./fiber.ts"

/** Un valor publicado bajo una key, junto con la fiber que lo publica. */
export interface Dependency {
  readonly name: string
  readonly fiber: Fiber
  /** `check` decide, al resolver la dependencia para un consumidor, si la acepta. */
  readonly check?: (() => boolean) | undefined
  value: unknown
}

/**
 * Una dependencia está disponible cuando su proveedor está activo.
 *
 * Es el criterio único de disponibilidad: lo usan la resolución de dependencias de una fiber
 * y la lectura reflexiva estricta, de modo que `ctx.get(name)` y el acceso mediado no puedan
 * discrepar sobre si una key está disponible.
 */
export function isAvailable(dependency: Dependency): boolean {
  return dependency.fiber.state === FiberState.ACTIVE
}

/** Fiber que sigue unas keys y debe re-evaluar su resolución cuando alguna cambia. */
export interface Consumer {
  _refresh(): void
  /**
   * Espera a que la fiber se asiente. Lo usa el proveedor para retirarse después de sus
   * consumidores, en vez de borrar su entrada mientras ellos todavía la están revirtiendo.
   */
  await(): Promise<unknown>
}

/**
 * Tabla de dependencias del árbol de contextos.
 *
 * La política inicial es de un único proveedor por key: publicar una key ya provista falla de
 * forma atómica, sin política implícita de `last-wins`. Los namespaces lógicos (`isolate`)
 * llegarán en una fase posterior.
 */
export class Registry {
  #dependencies = new Map<string, Dependency>()
  #consumers = new Map<string, Set<Consumer>>()

  /** La dependencia publicada bajo `name`, si existe. */
  get(name: string): Dependency | undefined {
    return this.#dependencies.get(name)
  }

  /**
   * Publica una dependencia.
   *
   * La inserción es atómica: si la key ya está provista, lanza sin haber modificado la tabla.
   */
  insert(dependency: Dependency): void {
    if (this.#dependencies.has(dependency.name)) {
      throw new StromaError(ErrorCode.PROVIDER_CONFLICT, dependency.name)
    }
    this.#dependencies.set(dependency.name, dependency)
  }

  /** Retira una dependencia, solo si sigue siendo la misma publicación. */
  remove(dependency: Dependency): void {
    if (this.#dependencies.get(dependency.name) === dependency) {
      this.#dependencies.delete(dependency.name)
    }
  }

  /**
   * Resuelve el valor de `name`.
   *
   * Es la lectura reflexiva de bajo nivel: con `strict` (por defecto) una dependencia cuyo
   * proveedor todavía no está activo se resuelve como ausente; con `strict === false` se
   * devuelve el valor publicado sin comprobar el lifecycle del proveedor.
   */
  resolve(name: string, strict = true): unknown {
    const dependency = this.#dependencies.get(name)
    if (!dependency) return undefined
    if (strict && !isAvailable(dependency)) return undefined
    return dependency.value
  }

  /**
   * Registra una fiber como consumidora requerida de las keys indicadas.
   *
   * Solo `inject` entra aquí: una key de `optional` no compone la resolución de la fiber, así que
   * no puede hacerla transicionar y no debe contarla como consumidora a la que un proveedor tenga
   * que esperar al retirarse.
   */
  track(consumer: Consumer, names: readonly string[]): () => void {
    for (const name of names) {
      const consumers = this.#consumers.get(name) ?? new Set<Consumer>()
      consumers.add(consumer)
      this.#consumers.set(name, consumers)
    }
    return () => {
      for (const name of names) this.#consumers.get(name)?.delete(consumer)
    }
  }

  /** Re-evalúa la resolución de las fibers que siguen alguna de las keys y las devuelve. */
  notify(names: readonly string[]): Consumer[] {
    const consumers = new Set<Consumer>()
    for (const name of names) {
      for (const consumer of this.#consumers.get(name) ?? []) consumers.add(consumer)
    }
    for (const consumer of consumers) consumer._refresh()
    return [...consumers]
  }
}
