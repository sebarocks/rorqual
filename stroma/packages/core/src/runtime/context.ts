import type { Cleanup, EffectSetup } from "./effect.ts"
import { Fiber } from "./fiber.ts"

/**
 * El Context es la única superficie mediada sobre el runtime.
 *
 * Los contextos derivados forman una cadena de prototipos sobre su padre: las lecturas caen
 * hacia los contextos ancestros mientras cada contexto conserva su propia fiber. `root` es
 * una propiedad propia del contexto raíz y se resuelve por la cadena; `fiber` es propia de
 * cada contexto derivado.
 */
export class Context {
  declare readonly root: Context
  declare readonly fiber: Fiber

  private constructor() {}

  /** Crea un contexto raíz ligado a una fiber raíz. */
  static create(): Context {
    const ctx = Object.create(Context.prototype) as Context
    Object.defineProperties(ctx, {
      root: { value: ctx, enumerable: true },
      fiber: { value: new Fiber(ctx, undefined, "root"), enumerable: true },
    })
    return ctx
  }

  /** Deriva un contexto hijo con su propia fiber, enlazado por la cadena de prototipos. */
  derive(): Context {
    const ctx = Object.create(this) as Context
    Object.defineProperty(ctx, "fiber", {
      value: new Fiber(ctx, this.fiber),
      enumerable: true,
    })
    return ctx
  }

  /** Instala un efecto atribuido a la fiber de este contexto. */
  effect(setup: EffectSetup): Cleanup {
    return this.fiber.effect(setup)
  }
}
