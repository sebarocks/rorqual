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

/** Estados de lifecycle de una fiber. */
export enum FiberState {
  PENDING = "PENDING",
  LOADING = "LOADING",
  ACTIVE = "ACTIVE",
  UNLOADING = "UNLOADING",
  FAILED = "FAILED",
  DISPOSED = "DISPOSED",
}

let counter = 0

/**
 * Una instancia viva de un componente y la dueña de los efectos instalados por su Context.
 *
 * La Fase 1 implementa identidad, atribución de efectos, epoch como token de cancelación y
 * reversión. La resolución de dependencias, el epoch derivado de los proveedores y las
 * transiciones encadenadas llegan en las fases siguientes; por eso `state` solo distingue
 * `ACTIVE`, `UNLOADING` y `DISPOSED` y el epoch es un token que el runtime reemplaza.
 */
export class Fiber {
  /** Identidad de la fiber; `null` una vez retirada. */
  uid: string | null
  readonly parent: Fiber | undefined
  state: FiberState = FiberState.ACTIVE

  readonly #ctx: Context
  readonly #stack: EffectStack
  readonly #log = new ErrorLog()
  #epoch: unknown
  #sealed = false
  #disposal: Promise<TeardownResult> | undefined

  constructor(ctx: Context, parent?: Fiber, uid?: string) {
    this.#ctx = ctx
    this.parent = parent
    this.uid = uid ?? `fiber-${++counter}`
    this.#stack = new EffectStack(this.#log)
    this.#epoch = Object.freeze({ fiber: this.uid })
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

  /** Espera a que todas las instalaciones en vuelo de esta fiber se hayan asentado. */
  async await(): Promise<this> {
    await this.#stack.pending.settle()
    return this
  }

  /** Revierte todos los efectos de esta fiber. Idempotente. */
  dispose(): Promise<TeardownResult> {
    return (this.#disposal ??= this.#teardown())
  }

  /**
   * Token del epoch actual. Detalle de implementación: el epoch es la identidad de la
   * resolución de dependencias y el loader lo reemplaza cuando cambian los proveedores.
   */
  _epoch(): unknown {
    return this.#epoch
  }

  /** Reemplaza el epoch, cancelando una instalación en vuelo en su próxima etapa. */
  _setEpoch(epoch: unknown): void {
    this.#epoch = epoch
  }

  async #teardown(): Promise<TeardownResult> {
    this.state = FiberState.UNLOADING
    const from = this.#log.errors.length
    await this.#stack.drain()
    this.#sealed = true
    this.uid = null
    this.state = FiberState.DISPOSED
    return { errors: this.#log.errors.slice(from), settled: true }
  }
}
