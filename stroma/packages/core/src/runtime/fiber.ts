import type { Component } from "./component.ts"
import type { Context } from "./context.ts"
import {
  type Cleanup,
  EffectScope,
  type EffectSetup,
  EffectStack,
  ErrorLog,
  type TeardownResult,
} from "./effect.ts"
import { ErrorCode, StromaError } from "./errors.ts"
import type { Consumer, Dependency, Registry } from "./registry.ts"
import { REGISTRY } from "./symbols.ts"

/** Estados de lifecycle de una fiber. */
export enum FiberState {
  PENDING = "PENDING",
  LOADING = "LOADING",
  ACTIVE = "ACTIVE",
  UNLOADING = "UNLOADING",
  FAILED = "FAILED",
  DISPOSED = "DISPOSED",
}

/**
 * Epoch de una resolución de dependencias no satisfecha. La identidad de una resolución
 * satisfecha es la lista de proveedores que la componen.
 */
const INACTIVE = "__INACTIVE__"

let counter = 0

/** Opciones de construcción de una fiber. */
export interface FiberInit {
  readonly parent?: Fiber | undefined
  readonly uid?: string | undefined
  readonly component?: Component | undefined
  readonly config?: unknown
}

/** Normaliza y valida una lista de keys declarada por un componente. */
function normalizeKeys(keys: readonly string[] | undefined, field: string): readonly string[] {
  if (keys === undefined) return []
  if (!Array.isArray(keys) || keys.some((key) => typeof key !== "string")) {
    throw new StromaError(ErrorCode.INVALID_COMPONENT, `\`${field}\` must be an array of strings`)
  }
  return [...keys]
}

/** Una dependencia cuyo `check` falla se resuelve como ausente para este consumidor. */
function accepts(dependency: Dependency): boolean {
  if (!dependency.check) return true
  try {
    return dependency.check()
  } catch {
    return false
  }
}

/**
 * Una instancia viva de un componente y la dueña de los efectos instalados por su Context.
 *
 * Esta fase implementa identidad, atribución de efectos, resolución de dependencias,
 * activación cuando las dependencias están satisfechas y confinamiento del acceso. La
 * desactivación, el reload por cambio de proveedor y el encadenamiento de transiciones
 * (`inertia`) llegan en la fase siguiente: hoy una fiber activa que pierde una dependencia
 * conserva su `store` hasta que se la descarga.
 */
export class Fiber implements Consumer {
  /** Identidad de la fiber; `null` una vez retirada. */
  uid: string | null
  readonly parent: Fiber | undefined
  readonly component: Component | undefined
  readonly inject: readonly string[]
  readonly optional: readonly string[]
  readonly provide: readonly string[]
  config: unknown
  state: FiberState

  readonly #ctx: Context
  readonly #stack: EffectStack
  readonly #log = new ErrorLog()
  readonly #registry: Registry
  #untrack: (() => void) | undefined
  /** Resolución objetivo, recalculada por `_refresh`. */
  #resolved = new Map<string, Dependency>()
  /** Resolución con la que la fiber se activó, y que el acceso mediado consulta. */
  #store = new Map<string, Dependency>()
  #epoch: unknown
  #inertia: Promise<void> | undefined
  #sealed = false
  #disposal: Promise<TeardownResult> | undefined

  constructor(ctx: Context, init: FiberInit = {}) {
    this.#ctx = ctx
    this.uid = init.uid ?? `fiber-${++counter}`
    this.parent = init.parent
    this.component = init.component
    this.config = init.config

    if (init.component !== undefined && typeof init.component.apply !== "function") {
      throw new StromaError(ErrorCode.INVALID_COMPONENT, "`apply` must be a function")
    }
    this.inject = normalizeKeys(init.component?.inject, "inject")
    this.optional = normalizeKeys(init.component?.optional, "optional")
    this.provide = normalizeKeys(init.component?.provide, "provide")

    this.#stack = new EffectStack(this.#log)
    // Una fiber sin componente es infraestructura: no declara keys y está activa desde el inicio.
    this.#epoch = this.component ? INACTIVE : ""
    this.state = this.component ? FiberState.PENDING : FiberState.ACTIVE

    this.#registry = ctx[REGISTRY]
    this.#untrack = this.component
      ? this.#registry.track(this, [...this.inject, ...this.optional])
      : undefined
  }

  /** El Context ligado a esta fiber. */
  get ctx(): Context {
    return this.#ctx
  }

  /** Entradas pendientes de reversión. Cero tras un teardown completo. */
  get pendingEffects(): number {
    return this.#stack.size
  }

  /** Errores reportados al instalar o revertir los efectos de esta fiber. */
  get errors(): readonly unknown[] {
    return this.#log.errors
  }

  /**
   * Keys requeridas que todavía no están resueltas.
   *
   * Es el diagnóstico de por qué una fiber permanece `PENDING`: una dependencia que nunca
   * aparece o un ciclo de dependencias requeridas.
   */
  get unresolved(): readonly string[] {
    return this.inject.filter((name) => !this.#resolved.has(name))
  }

  /** Lanza salvo que todavía se puedan instalar efectos en esta fiber. */
  assertActive(): void {
    if (this.#sealed) throw new StromaError(ErrorCode.INACTIVE_FIBER)
  }

  /**
   * Instala un efecto atribuido a esta fiber y devuelve su inverso.
   *
   * El scope del efecto se registra en el acumulador de la fiber al crearse, así que los
   * efectos anidados dentro del setup revierten antes que el efecto que los contiene.
   */
  effect(setup: EffectSetup): Cleanup {
    this.assertActive()
    const scope = new EffectScope(this.#stack, this.#log, () => this.#epoch)
    const dispose = (): Promise<void> => scope.teardown().then(() => {})
    const remove = this.#stack.append(dispose)
    try {
      scope.run(setup)
    } catch (error) {
      remove()
      void dispose()
      throw error
    }
    return async () => {
      remove()
      await dispose()
    }
  }

  /**
   * Espera a que la transición en vuelo se asiente.
   *
   * Una activación fallida no se propaga por aquí: queda observable en `state` y `errors`.
   */
  async await(): Promise<this> {
    while (this.#inertia) await this.#inertia
    await this.#stack.pending.settle()
    return this
  }

  /** Revierte todos los efectos de esta fiber. Idempotente. */
  dispose(): Promise<TeardownResult> {
    return (this.#disposal ??= this.#teardown())
  }

  /** Token del epoch actual. */
  _epoch(): unknown {
    return this.#epoch
  }

  /** Reemplaza el epoch, cancelando una instalación en vuelo en su próxima etapa. */
  _setEpoch(epoch: unknown): void {
    if (epoch === this.#epoch) return
    this.#epoch = epoch
    if (!this.component) return
    // Una transición en vuelo no se concurre: la Fase 3 re-evaluará el epoch al terminar.
    if (this.#inertia) return
    if (epoch === INACTIVE) return
    this.#inertia = this.#activate().finally(() => {
      this.#inertia = undefined
    })
  }

  /**
   * Recalcula la resolución objetivo contra el registro y dispara la transición si el epoch
   * cambió.
   */
  _refresh(): void {
    const resolved = new Map<string, Dependency>()
    let epoch = ""
    let satisfied = true
    for (const name of [...this.inject, ...this.optional]) {
      const dependency = this.#registry.get(name)
      if (!dependency || !accepts(dependency)) {
        if (this.inject.includes(name)) satisfied = false
        continue
      }
      resolved.set(name, dependency)
      epoch += `:${dependency.fiber.uid ?? "retired"}`
    }
    this.#resolved = resolved
    this._setEpoch(satisfied ? epoch : INACTIVE)
  }

  /** Detalle interno: resuelve dependencias y activa la fiber si están satisfechas. */
  _start(): void {
    this._refresh()
  }

  /**
   * Acceso mediado de lectura: resuelve `name` por la cadena de fibers.
   *
   * Cada fiber aporta el `store` con el que se activó, que contiene las dependencias que
   * resolvió y las keys que publica. El recorrido sube por los fibers padre, así que un
   * componente ve lo mismo que su contexto padre (semántica de Cordis): `inject` decide la
   * activación y el fallo rápido, no la visibilidad.
   *
   * Una key declarada por alguna fiber de la cadena que todavía no está resuelta produce un
   * error de acceso inactivo; si ninguna fiber de la cadena la aporta, el acceso es no
   * declarado. Una fiber sin componente es infraestructura, no puede declarar `inject` y lee
   * directamente del registro (es el caso del contexto raíz).
   */
  _read(name: string): unknown {
    if (!this.component) return this.#registry.resolve(name, false)
    return this.#chain(this, name)
  }

  /** Recorre la cadena de fibers desde `start` hasta resolver `name`. */
  #chain(start: Fiber, name: string): unknown {
    let fiber: Fiber | undefined = start
    while (fiber) {
      const dependency = fiber.#store.get(name)
      if (dependency) return dependency.value
      if (fiber.inject.includes(name) || fiber.optional.includes(name)) {
        throw new StromaError(ErrorCode.INACTIVE_ACCESS, name)
      }
      if (!fiber.component) break
      fiber = fiber.parent
    }
    throw new StromaError(ErrorCode.UNDECLARED_ACCESS, name)
  }

  /** Acceso mediado de escritura: solo keys que esta fiber declara y publica. */
  _write(name: string, value: unknown): void {
    this.#assertProvided(name)
    const dependency = this.#store.get(name)
    if (!dependency || dependency.fiber !== this) {
      throw new StromaError(ErrorCode.UNPROVIDED_SET, name)
    }
    dependency.value = value
  }

  /** Publica un valor bajo una key de `provide`. Falla de forma atómica si ya está provista. */
  _publish(name: string, value: unknown, check?: () => boolean): Dependency {
    this.#assertProvided(name)
    const dependency: Dependency = { name, value, fiber: this, check }
    this.#registry.insert(dependency)
    this.#store.set(name, dependency)
    this.#registry.notify([name])
    return dependency
  }

  /** Retira una publicación propia y notifica a sus consumidores. */
  _retract(dependency: Dependency): void {
    this.#registry.remove(dependency)
    if (this.#store.get(dependency.name) === dependency) {
      this.#store.delete(dependency.name)
    }
    this.#registry.notify([dependency.name])
  }

  /** Confina `provide` y `set` a las keys declaradas. La infraestructura no está confinada. */
  #assertProvided(name: string): void {
    if (!this.component) return
    if (!this.provide.includes(name)) {
      throw new StromaError(ErrorCode.UNDECLARED_PROVIDE, name)
    }
  }

  /**
   * Activa la fiber: publica la resolución con la que se activa, ejecuta `apply` y drena el
   * iterador de efectos.
   *
   * Si la instalación falla, revierte las etapas completadas y deja la fiber `PENDING`: una
   * transición fallida no puede declarar `ACTIVE` una fiber cuyos efectos no se instalaron.
   */
  async #activate(): Promise<void> {
    const component = this.component
    if (!component) return
    this.state = FiberState.LOADING
    this.#store = new Map(this.#resolved)
    const scope = new EffectScope(this.#stack, this.#log, () => this.#epoch)
    const dispose = (): Promise<void> => scope.teardown().then(() => {})
    const remove = this.#stack.append(dispose)
    let failed = false
    try {
      const iterator = await component.apply(this.#ctx, this.config)
      scope.install(iterator)
      await this.#stack.pending.settle()
    } catch (error) {
      failed = true
      this.#log.report(error)
    }
    if (failed || scope.failed) {
      remove()
      await scope.teardown()
      this.#store = new Map()
      this.state = FiberState.PENDING
      return
    }
    this.state = FiberState.ACTIVE
  }

  async #teardown(): Promise<TeardownResult> {
    this.state = FiberState.UNLOADING
    this.#untrack?.()
    this.#untrack = undefined
    const from = this.#log.errors.length
    await this.#stack.drain()
    this.#resolved = new Map()
    this.#store = new Map()
    this.#sealed = true
    this.uid = null
    this.state = FiberState.DISPOSED
    return { errors: this.#log.errors.slice(from), settled: true }
  }
}
