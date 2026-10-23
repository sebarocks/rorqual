import type { Component } from "./component.ts"
import type { Context } from "./context.ts"
import {
  type Cleanup,
  EffectScope,
  type EffectSetup,
  EffectStack,
  ErrorLog,
  type ErrorSink,
  type TeardownResult,
} from "./effect.ts"
import { ErrorCode, StromaError } from "./errors.ts"
import { type EventBus, LifecycleEvent } from "./events.ts"
import { type Consumer, type Dependency, isAvailable, type Registry } from "./registry.ts"
import { EVENTS, REGISTRY } from "./symbols.ts"

/**
 * Estados de lifecycle de una fiber.
 *
 * Es un objeto constante y no un `enum` para que el módulo sea sintaxis erasable: Node lo ejecuta
 * en modo strip-only sin `--experimental-transform-types` (Node 26 ya no ofrece esa flag), y Deno y
 * Bun lo consumen igual. El tipo homónimo conserva el uso en posiciones de tipo.
 */
export const FiberState = {
  PENDING: "PENDING",
  LOADING: "LOADING",
  ACTIVE: "ACTIVE",
  UNLOADING: "UNLOADING",
  FAILED: "FAILED",
  DISPOSED: "DISPOSED",
} as const

export type FiberState = (typeof FiberState)[keyof typeof FiberState]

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
 * El lifecycle es reactivo y tiene un único escritor lógico por fiber: como mucho hay una
 * transición en vuelo (`#inertia`). La fiber distingue la resolución objetivo (`#resolved`) de
 * la resolución con la que se activó (`#store`), y un cambio de epoch dispara la transición.
 *
 * El epoch se graba siempre, así que un cambio que llega durante una transición no se pierde: la
 * transición en curso lo detecta al terminar y encadena la contraria (el ping-pong
 * `#reload`/`#unload`). Eso es lo que hace que `restart()` y `update()` sean triviales: no hay
 * ninguna primitiva de desactivación, solo el epoch.
 */
export class Fiber implements Consumer {
  readonly parent: Fiber | undefined
  readonly component: Component | undefined
  readonly inject: readonly string[]
  readonly optional: readonly string[]
  readonly provide: readonly string[]
  #config: unknown

  #uid: string | null
  #state: FiberState
  /**
   * La última transición terminó en un estado que el runtime no puede dar por consistente (una
   * descarga cuyos inversos fallaron). Una fiber fallida no reacciona a cambios de epoch: la
   * desbloquean `restart()` o `update()`.
   */
  #failed = false

  readonly #ctx: Context
  readonly #bus: EventBus
  readonly #log = new ErrorLog()
  /**
   * Sink de los efectos de esta fiber. Reporta al log y publica `internal/error`, así que un fallo
   * de instalación o de reversión es observable por evento además de por `errors`.
   */
  readonly #sink: ErrorSink = { report: (error) => this.#report(error) }
  readonly #stack: EffectStack
  readonly #registry: Registry
  #untrack: (() => void) | undefined
  /** Resolución objetivo, recalculada por `_refresh`. */
  #resolved = new Map<string, Dependency>()
  /** Resolución con la que la fiber se activó, y que el acceso mediado consulta. */
  #store = new Map<string, Dependency>()
  /** Keys que esta fiber publicó y todavía no retiró. */
  #published = new Set<string>()
  #epoch: unknown
  /** Transición en vuelo. Es el único escritor del lifecycle. */
  #inertia: Promise<void> | undefined
  #sealed = false
  #disposal: Promise<void> | undefined

  constructor(ctx: Context, init: FiberInit = {}) {
    this.#ctx = ctx
    this.#bus = ctx[EVENTS]
    this.#uid = init.uid ?? `fiber-${++counter}`
    this.parent = init.parent
    this.component = init.component
    this.#config = init.config

    if (init.component !== undefined && typeof init.component.apply !== "function") {
      throw new StromaError(ErrorCode.INVALID_COMPONENT, "`apply` must be a function")
    }
    this.inject = normalizeKeys(init.component?.inject, "inject")
    this.optional = normalizeKeys(init.component?.optional, "optional")
    this.provide = normalizeKeys(init.component?.provide, "provide")

    this.#stack = new EffectStack(this.#sink)
    // Una fiber sin componente es infraestructura: no declara keys y está activa desde el inicio.
    this.#epoch = this.component ? INACTIVE : ""
    this.#state = this.#restState()

    this.#registry = ctx[REGISTRY]
    // Solo las keys requeridas hacen a la fiber consumidora: la resolución (y por tanto su
    // transición) se compone únicamente de `inject`, así que una key de `optional` no puede
    // provocar un cambio de epoch. Además, un proveedor que espera a sus consumidores al retirarse
    // (D28) no debe esperar a quien no depende de él: hacerlo cierra ciclos de espera mutua.
    this.#untrack = this.component ? this.#registry.track(this, this.inject) : undefined
  }

  /** El Context ligado a esta fiber. */
  get ctx(): Context {
    return this.#ctx
  }

  /** Identidad de la fiber; `null` una vez retirada. */
  get uid(): string | null {
    return this.#uid
  }

  /** Estado de lifecycle de la fiber. */
  get state(): FiberState {
    return this.#state
  }

  /**
   * Configuración con la que se activó el componente.
   *
   * Es de solo lectura: la única forma de reemplazarla es `update()`, que pasa por el lifecycle y
   * recalcula la resolución. Un campo público mutable dejaría cambiar la config sin recargar, con
   * el `store` y los efectos describiendo una composición que ya no es la declarada.
   */
  get config(): unknown {
    return this.#config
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
   * aparece, un ciclo de dependencias requeridas, o un proveedor que todavía no está activo.
   * Una fiber `PENDING` con `unresolved` vacío está así porque su última activación falló; el
   * motivo está en `errors`.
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
    const scope = new EffectScope(this.#stack, this.#sink, () => this.#epoch)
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
   * Espera a que la fiber se asiente: sin transición en vuelo y sin instalaciones pendientes.
   *
   * El bucle vuelve a comprobar porque una transición puede encadenar otra (o arrancar durante
   * el settle de las instalaciones). Una activación fallida no se propaga por aquí: queda
   * observable en `state` y `errors`.
   */
  async await(): Promise<this> {
    while (true) {
      while (this.#inertia) await this.#inertia
      await this.#stack.pending.settle()
      if (!this.#inertia) return this
    }
  }

  /**
   * Revierte todos los efectos de esta fiber y la retira. Idempotente.
   *
   * Devuelve `Promise<void>` (el paper): el `TeardownResult` se publica por el evento
   * `internal/dispose`, que es la vía de observación de los errores recolectados (D5).
   */
  dispose(): Promise<void> {
    return (this.#disposal ??= this.#teardown().then(() => {}))
  }

  /**
   * Descarga la fiber y la vuelve a activar con su resolución actual.
   *
   * No es una primitiva nueva: fuerza el epoch a inactivo, recalcula la resolución objetivo y
   * espera a que el ping-pong converja. Es además la salida explícita de una fiber `FAILED`.
   */
  async restart(): Promise<void> {
    this.assertActive()
    this.#failed = false
    this.#setState()
    this._setEpoch(INACTIVE)
    this._refresh()
    await this.await()
  }

  /**
   * Reemplaza la configuración de la fiber y la recarga.
   *
   * Es la única vía de cambio: `config` es de solo lectura, así que no se puede reescribir sin
   * pasar por el lifecycle. Antes de aplicar el cambio publica `internal/update`, que es vetable:
   * un observador que devuelve `false` cancela el reemplazo (la config y la resolución quedan
   * intactas). Es el punto de validación de la config del MVP; un esquema formal es Fase 8.
   */
  async update(config: unknown): Promise<void> {
    this.assertActive()
    const allowed = await this._bail(LifecycleEvent.UPDATE, [this, config])
    if (!allowed) return
    this.#config = config
    await this.restart()
  }

  /** Token del epoch actual. */
  _epoch(): unknown {
    return this.#epoch
  }

  /** Publica un evento de lifecycle. Detalle interno. */
  _emit(name: string, args: readonly unknown[]): void {
    this.#bus.emit(name, args, this.#log)
  }

  /** Publica un evento vetable y devuelve si ningún observador lo vetó. Detalle interno. */
  _bail(name: string, args: readonly unknown[]): Promise<boolean> {
    return this.#bus.bail(name, args, this.#log)
  }

  /**
   * Registra un error en el log y lo publica como `internal/error`.
   *
   * El evento se emite con el log como sink, no con `#report`: un observador de `internal/error`
   * que lance se registra sin volver a publicar, así que no hay recursión.
   */
  #report(error: unknown): void {
    this.#log.report(error)
    this._emit(LifecycleEvent.ERROR, [error])
  }

  /**
   * Fija el epoch y arranca la transición correspondiente.
   *
   * El epoch se graba **antes** de mirar si hay una transición en vuelo: así el último cambio
   * gana, y la transición que está corriendo se entera al terminar (la comparación del final de
   * `#reload` y el de `#unload`). No se arranca nada si la fiber está retirada o fallida.
   */
  _setEpoch(epoch: unknown): void {
    if (epoch === this.#epoch) return
    const previous = this.#epoch
    if (this.#sealed || this.#failed) return
    this.#epoch = epoch
    if (!this.component) return
    if (this.#inertia) return
    if (epoch !== INACTIVE && previous === INACTIVE) {
      this.#inertia = this.#transition(this.#reload())
      this.#setState(FiberState.LOADING)
    } else {
      this.#inertia = this.#transition(this.#unload())
      this.#setState(FiberState.UNLOADING)
    }
  }

  /**
   * Estado de reposo: el que corresponde a los hechos cuando no hay transición en vuelo.
   *
   * `LOADING` y `UNLOADING` son los únicos estados transitorios, y los publica `#setState` desde
   * la transición que los produce.
   */
  #restState(): FiberState {
    if (this.#uid === null) return FiberState.DISPOSED
    if (this.#failed) return FiberState.FAILED
    // Una fiber de infraestructura no tiene resolución que satisfacer: está activa salvo retirada.
    if (!this.component) return FiberState.ACTIVE
    if (this.#epoch !== INACTIVE) return FiberState.ACTIVE
    return FiberState.PENDING
  }

  /**
   * Publica un estado (el transitorio indicado, o el de reposo) y notifica a los consumidores
   * cuando la fiber cruza el límite `ACTIVE`.
   *
   * El cruce es lo que hace visible una publicación al activarse, y su retirada al empezar a
   * descargarse. Es el equivalente dirigido por estado de la notificación que antes se hacía a
   * mano al final de la activación (D13).
   */
  #setState(transition?: FiberState): void {
    const previous = this.#state
    this.#state = transition ?? this.#restState()
    if (previous === this.#state) return
    this._emit(LifecycleEvent.STATUS, [this, previous, this.#state])
    if (previous !== FiberState.ACTIVE && this.#state !== FiberState.ACTIVE) return
    if (this.#published.size) this.#registry.notify([...this.#published])
  }

  /**
   * Sigue una transición garantizando que `#inertia` nunca rechace.
   *
   * Es defensivo: no se encontró un caso determinista que haga rechazar a `#reload` ni a
   * `#unload` (ambos se tragan su propio trabajo y reportan al sink). Si ocurriera, un rechazo
   * colgado de `#inertia` sería un unhandled rejection, así que se reporta y se deja la fiber en
   * un estado de reposo con el error observable.
   */
  #transition(task: Promise<void>): Promise<void> {
    return task.catch((error) => {
      this.#report(error)
      this.#epoch = INACTIVE
      this.#inertia = undefined
      this.#setState()
    })
  }

  /**
   * Recalcula la resolución objetivo contra el registro y dispara la transición si el epoch
   * cambió.
   *
   * Una key que esta misma fiber publica no entra en la resolución: la ve por su propio `store`,
   * que es lo que pide el paper ("la resolución debe usar el store interno de la fiber").
   * Incluirla haría oscilar a la fiber, porque al activarse la key se vuelve disponible (el epoch
   * cambiaría) y al descargarse vuelve a desaparecer. Si además la declara en `inject` sin
   * alternativa, sigue siendo un ciclo: un proveedor necesita estar activo para estar disponible.
   *
   * Solo las dependencias **requeridas** componen el epoch. Una opcional se resuelve en el `store`
   * cuando está presente al activarse, pero su aparición o desaparición no recarga la fiber. Si
   * contara, un ciclo con una arista opcional oscilaría: activarse vuelve disponible la key que la
   * propia fiber consume, lo que cambia su epoch, la descarga, retira su publicación y vuelve a
   * cambiar el epoch del otro extremo, sin punto fijo. Es la misma razón por la que Cordis no
   * notifica a un consumidor por una key que no declara en `inject`.
   */
  _refresh(): void {
    const resolved = new Map<string, Dependency>()
    let epoch = ""
    let satisfied = true
    for (const name of [...this.inject, ...this.optional]) {
      const dependency = this.#registry.get(name)
      if (
        !dependency || dependency.fiber === this || !isAvailable(dependency) || !accepts(dependency)
      ) {
        if (this.inject.includes(name)) satisfied = false
        continue
      }
      resolved.set(name, dependency)
      if (this.inject.includes(name)) epoch += `:${dependency.fiber.uid ?? "retired"}`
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
   * declarado. Una fiber sin componente es infraestructura, no puede declarar `inject`, y su
   * lectura consulta el registro sin comprobar el lifecycle del proveedor (D9).
   */
  _read(name: string): unknown {
    if (!this.component) return this.#readUnchecked(name)
    return this.#chain(this, name)
  }

  /**
   * Lectura mediada de una fiber de infraestructura.
   *
   * No comprueba el lifecycle del proveedor: el contexto raíz tiene que poder leer lo que
   * publica antes de que ninguna fiber dependa de ello (D9). Sí comprueba la existencia, de
   * modo que una key que el registro no conoce es un acceso no declarado y no un `undefined`
   * silencioso. La lectura reflexiva (`ctx.get`) es la que comprueba ausencia sin lanzar.
   */
  #readUnchecked(name: string): unknown {
    const dependency = this.#registry.get(name)
    if (!dependency) throw new StromaError(ErrorCode.UNDECLARED_ACCESS, name)
    return dependency.value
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
    this.#published.add(name)
    this._emit(LifecycleEvent.SERVICE, [name, value])
    this.#registry.notify([name])
    return dependency
  }

  /**
   * Retira una publicación propia y espera a sus consumidores.
   *
   * La fiber ya salió de `ACTIVE` antes de drenar, así que el proveedor dejó de estar disponible
   * para nuevas activaciones. Aquí se retira del registro, se notifica a los consumidores que
   * todavía dependían de él y se espera a que terminen su teardown antes de borrar su propia
   * entrada del `store`. Es el orden que pide el paper (el proveedor se retira después de sus
   * consumidores) y lo que permite que un consumidor siga leyendo la dependencia contra la que se
   * activó mientras su cleanup termina. Un consumidor fallido también se asienta, así que no
   * bloquea indefinidamente al proveedor.
   */
  async _retract(dependency: Dependency): Promise<void> {
    this.#registry.remove(dependency)
    this.#published.delete(dependency.name)
    this._emit(LifecycleEvent.SERVICE, [dependency.name, undefined])
    const consumers = this.#registry.notify([dependency.name])
    await Promise.allSettled(consumers.map((consumer) => consumer.await()))
    if (this.#store.get(dependency.name) === dependency) {
      this.#store.delete(dependency.name)
    }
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
   * Si la instalación falla, revierte las etapas completadas, deja el epoch inactivo y deja que
   * el desenlace decida: como el epoch cambió, se encadena una descarga que además revierte
   * cualquier efecto que el componente haya instalado por fuera del iterador. Una transición
   * fallida nunca puede declarar `ACTIVE` una fiber cuyos efectos no se instalaron.
   *
   * Al terminar se re-comprueba el epoch. Si cambió mientras cargaba (llegó una dependencia
   * nueva, se retiró una, cambió un proveedor), se encadena la descarga en vez de descartar el
   * cambio.
   */
  async #reload(): Promise<void> {
    const component = this.component
    if (!component) return
    this.#store = new Map(this.#resolved)
    const startEpoch = this.#epoch
    const scope = new EffectScope(this.#stack, this.#sink, () => this.#epoch)
    const dispose = (): Promise<void> => scope.teardown().then(() => {})
    const remove = this.#stack.append(dispose)
    let failed = false
    try {
      // El callback del componente corre fuera del prefijo sincrónico de la transición: cuando
      // instala efectos y notifica a sus consumidores, `#inertia` ya está publicado, así que una
      // reentrada no puede arrancar una segunda transición encima de esta (la clase de bug que
      // D14 parcheaba).
      await Promise.resolve()
      const iterator = await component.apply(this.#ctx, this.config)
      scope.install(iterator)
      await this.#stack.pending.settle()
    } catch (error) {
      failed = true
      this.#report(error)
    }
    if (failed || scope.failed) {
      remove()
      await scope.teardown()
      this.#store = new Map()
      // Un cambio que llegó durante la activación no se descarta: si el epoch ya se movió, se
      // conserva y el encadenamiento de abajo reintenta con la resolución nueva. Solo se fuerza
      // inactivo cuando la resolución sigue siendo la que falló, para no reintentar en bucle.
      if (this.#epoch === startEpoch) this.#epoch = INACTIVE
    }
    if (this.#epoch === startEpoch) {
      this.#inertia = undefined
      this.#setState()
      return
    }
    this.#inertia = this.#transition(this.#unload())
    this.#setState(FiberState.UNLOADING)
  }

  /**
   * Descarga la fiber sin retirarla: revierte sus efectos, deja de publicar y conserva la
   * identidad, de modo que el epoch pueda volver a activarla.
   *
   * No es el teardown terminal (eso es `#teardown`): no sella la fiber ni vacía el `uid`. Si
   * algún inverso falla, la fiber queda `FAILED`, porque el runtime ya no puede dar por
   * revertidos sus efectos; es la única transición que bloquea las siguientes.
   */
  async #unload(): Promise<void> {
    const from = this.#log.errors.length
    await this.#stack.drain()
    this.#store = new Map()
    this.#published.clear()
    if (this.#log.errors.length > from) {
      this.#epoch = INACTIVE
      this.#failed = true
      this.#inertia = undefined
      this.#setState()
      return
    }
    if (this.#epoch === INACTIVE) {
      this.#inertia = undefined
      this.#setState()
      return
    }
    this.#inertia = this.#transition(this.#reload())
    this.#setState(FiberState.LOADING)
  }

  async #teardown(): Promise<TeardownResult> {
    // Una transición en vuelo debe asentarse antes de drenar: si no, la activación podría
    // instalar efectos después de que el acumulador quedó vacío.
    while (this.#inertia) await this.#inertia
    // El proveedor deja de estar disponible antes de ejecutar sus propios inversos (el estado
    // sale de `ACTIVE`, que es el criterio de disponibilidad).
    this.#setState(FiberState.UNLOADING)
    this.#untrack?.()
    this.#untrack = undefined
    const from = this.#log.errors.length
    await this.#stack.drain()
    this.#resolved = new Map()
    this.#store = new Map()
    this.#published.clear()
    this.#sealed = true
    // El estado terminal y el evento de teardown se publican con el `uid` todavía puesto: son la
    // notificación de la retirada, y un observador necesita identificar la fiber. El `uid` se
    // vacía después, así que en reposo sigue valiendo `DISPOSED` ⟺ `uid === null`.
    this.#setState(FiberState.DISPOSED)
    const result: TeardownResult = { errors: this.#log.errors.slice(from), settled: true }
    this._emit(LifecycleEvent.DISPOSE, [this, result])
    this.#uid = null
    return result
  }
}
