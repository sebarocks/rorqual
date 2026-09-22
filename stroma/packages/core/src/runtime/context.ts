import type { Component } from "./component.ts"
import type { Cleanup, EffectSetup } from "./effect.ts"
import { EventBus, type Events, LifecycleEvent, type Listener } from "./events.ts"
import { Fiber, type FiberInit } from "./fiber.ts"
import { Registry } from "./registry.ts"
import type { Services } from "./services.ts"
import { EVENTS, REGISTRY } from "./symbols.ts"

/** Propiedades que nunca se resuelven como acceso mediado. */
const RESERVED = ["prototype", "then"]

/**
 * Las propiedades especiales no son keys de servicio: las palabras reservadas (`then`, para
 * que un contexto no sea thenable), los índices numéricos y los nombres con prefijo `_`, que
 * son el espacio de los detalles internos del runtime.
 */
function isSpecialName(name: string): boolean {
  return RESERVED.includes(name) || /^\d+$/.test(name) || name.startsWith("_")
}

/**
 * Handler del Context.
 *
 * Solo el contexto raíz es un proxy: los contextos derivados cuelgan de él por la cadena de
 * prototipos, así que el handler se ejecuta con el contexto que realmente accedió como
 * `receiver`. Los accesos que no existen como propiedades se resuelven como acceso mediado
 * contra la fiber de ese contexto.
 */
const HANDLER: ProxyHandler<Context> = {
  get(target, prop, receiver) {
    if (typeof prop === "symbol" || isSpecialName(prop)) {
      return Reflect.get(target, prop, receiver)
    }
    if (Reflect.has(target, prop)) return Reflect.get(target, prop, receiver)
    return (receiver as Context).fiber._read(prop)
  },
  set(target, prop, value: unknown, receiver) {
    if (typeof prop === "symbol" || isSpecialName(prop)) {
      return Reflect.set(target, prop, value, receiver)
    }
    ;(receiver as Context).fiber._write(prop, value)
    return true
  },
}

/**
 * El Context es la única superficie mediada sobre el runtime.
 *
 * Tiene dos niveles de acceso, implementados sobre un único objeto. El acceso **reflexivo**
 * (`get`, `set`, `provide`, `effect`, `use`) es infraestructura y opera sobre el registro y
 * el lifecycle. El acceso **mediado** (`ctx.counter`, `ctx.greeting`) lo resuelve el handler
 * del proxy contra el `store` de la fiber, y rechaza los accesos no declarados o inactivos.
 *
 * Los contextos derivados forman una cadena de prototipos sobre su padre: las lecturas caen
 * hacia los contextos ancestros mientras cada contexto conserva su propia fiber.
 */
export interface Context extends Services, Events {}

export class Context {
  declare readonly root: Context
  declare readonly fiber: Fiber
  declare readonly [REGISTRY]: Registry
  declare readonly [EVENTS]: EventBus

  private constructor() {}

  /** Crea un contexto raíz ligado a su fiber raíz, al registro y al bus del árbol. */
  static create(): Context {
    const target = Object.create(Context.prototype) as Context
    const root = new Proxy(target, HANDLER)
    Object.defineProperty(target, REGISTRY, { value: new Registry() })
    Object.defineProperty(target, EVENTS, { value: new EventBus() })
    Object.defineProperties(target, {
      root: { value: root, enumerable: true },
      fiber: { value: new Fiber(root, { uid: "root" }), enumerable: true },
    })
    return root
  }

  /** Deriva un contexto hijo con una fiber de infraestructura. */
  derive(): Context {
    return this._derive({ parent: this.fiber })
  }

  /**
   * Crea el componente como una fiber hija y resuelve sus dependencias.
   *
   * Devuelve la fiber antes de que esté activa: la activación es asíncrona y ocurre cuando
   * sus dependencias están satisfechas. Un componente no debe asumir que lo están al volver
   * de `use`; puede esperar el asentamiento con `fiber.await()`.
   */
  use(component: Component, config?: unknown): Fiber {
    this.fiber.assertActive()
    const ctx = this._derive({ parent: this.fiber, component, config })
    const fiber = ctx.fiber
    // La vida del hijo queda atada a la del padre: retirar el padre retira a sus hijos, y un reload
    // del padre los recrea al volver a ejecutar `apply`. Es un efecto del padre, así que revierte
    // en su teardown y en el orden LIFO del acumulador (los hijos antes que los efectos propios).
    this.fiber.effect(() => () => fiber.dispose())
    this.fiber._emit(LifecycleEvent.FIBER, [fiber])
    fiber._start()
    return fiber
  }

  /**
   * Suscribe un observador a un evento, como efecto de la fiber de este contexto.
   *
   * La suscripción se atribuye a la fiber y se retira en su teardown, así que la observabilidad
   * cumple las mismas reglas de composición que cualquier otra operación del runtime.
   */
  on(name: string, listener: Listener): Cleanup {
    const bus = this[EVENTS]
    return this.fiber.effect(() => bus.add(name, listener))
  }

  /** Publica un evento de forma sincrónica. */
  emit(name: string, ...args: unknown[]): void {
    this.fiber._emit(name, args)
  }

  /** Publica un evento vetable y devuelve si ningún observador lo vetó. */
  bail(name: string, ...args: unknown[]): Promise<boolean> {
    return this.fiber._bail(name, args)
  }

  /** Instala un efecto atribuido a la fiber de este contexto. */
  effect(setup: EffectSetup): Cleanup {
    return this.fiber.effect(setup)
  }

  /**
   * Lectura reflexiva de una key del registro.
   *
   * Con `strict` (por defecto) exige que el proveedor esté activo, y es la forma de comprobar
   * de manera explícita la ausencia de una dependencia opcional. A diferencia del acceso
   * mediado, no lanza: una key no disponible se resuelve como `undefined`.
   */
  get(name: string, strict = true): unknown {
    return this[REGISTRY].resolve(name, strict)
  }

  /**
   * Escritura reflexiva del valor de una key ya provista por esta fiber.
   *
   * No cambia la identidad del proveedor, así que no provoca reload de sus consumidores.
   */
  set(name: string, value: unknown): void {
    this.fiber._write(name, value)
  }

  /**
   * Publica un valor bajo una key y devuelve su inverso.
   *
   * Como toda operación mutadora del Context, se atribuye automáticamente a la fiber actual:
   * no hace falta envolverla en `ctx.effect`.
   */
  provide(name: string, value: unknown, check?: () => boolean): Cleanup {
    const fiber = this.fiber
    return fiber.effect(() => {
      const dependency = fiber._publish(name, value, check)
      return () => fiber._retract(dependency)
    })
  }

  /** Crea un contexto hijo con la fiber indicada. Detalle interno. */
  _derive(init: FiberInit): Context {
    const ctx = Object.create(this) as Context
    const fiber = new Fiber(ctx, init)
    Object.defineProperty(ctx, "fiber", { value: fiber, enumerable: true })
    return ctx
  }
}
