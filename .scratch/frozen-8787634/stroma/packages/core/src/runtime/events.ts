import type { Cleanup, ErrorSink } from "./effect.ts"

/** Un observador de eventos. */
export type Listener = (...args: unknown[]) => unknown

/**
 * Superficie de eventos del Context.
 *
 * `on` registra un observador como efecto: se atribuye a la fiber del contexto y se retira en su
 * teardown, así que la propia observabilidad cumple las reglas de composición. `emit` notifica de
 * forma sincrónica, para observación; `bail` notifica de forma asíncrona y se detiene en el primer
 * observador que devuelve `false` (veto).
 */
export interface Events {
  on(name: string, listener: Listener): Cleanup
  emit(name: string, ...args: unknown[]): void
  bail(name: string, ...args: unknown[]): Promise<boolean>
}

/** Nombres de los eventos de lifecycle que publica el runtime. */
export const LifecycleEvent = {
  /** Inserción de una fiber de componente en el árbol. */
  FIBER: "internal/fiber",
  /** Cambio de estado: activación, transición, cancelación y fallo. */
  STATUS: "internal/status",
  /** Publicación o retirada de una key (reemplazo de proveedor). */
  SERVICE: "internal/service",
  /** Teardown terminal de una fiber, con su `TeardownResult`. */
  DISPOSE: "internal/dispose",
  /** Error recolectado al instalar o revertir efectos. */
  ERROR: "internal/error",
  /** Reemplazo de configuración; vetable. */
  UPDATE: "internal/update",
} as const

export type LifecycleEvent = (typeof LifecycleEvent)[keyof typeof LifecycleEvent]

/**
 * Bus de eventos del árbol de contextos.
 *
 * Es único por árbol: los observadores se registran por nombre y `emit`/`bail` los notifican a
 * todos. Un observador que lanza no interrumpe a los demás ni al lifecycle: el error se reporta al
 * sink de quien emite, que es el log de la fiber que publica el evento.
 */
export class EventBus {
  #listeners = new Map<string, Set<Listener>>()

  /** Registra un observador y devuelve su retirada. */
  add(name: string, listener: Listener): Cleanup {
    const listeners = this.#listeners.get(name) ?? new Set<Listener>()
    listeners.add(listener)
    this.#listeners.set(name, listeners)
    return () => {
      const current = this.#listeners.get(name)
      if (!current) return
      current.delete(listener)
      if (!current.size) this.#listeners.delete(name)
    }
  }

  /** Notifica a los observadores de forma sincrónica. */
  emit(name: string, args: readonly unknown[], sink?: ErrorSink): void {
    const listeners = this.#listeners.get(name)
    if (!listeners) return
    for (const listener of [...listeners]) {
      try {
        listener(...args)
      } catch (error) {
        sink?.report(error)
      }
    }
  }

  /**
   * Notifica a los observadores de forma asíncrona y se detiene en el primero que devuelve
   * `false`. Un observador que lanza se reporta y no veta.
   */
  async bail(name: string, args: readonly unknown[], sink?: ErrorSink): Promise<boolean> {
    const listeners = this.#listeners.get(name)
    if (!listeners) return true
    for (const listener of [...listeners]) {
      let result: unknown
      try {
        result = await listener(...args)
      } catch (error) {
        sink?.report(error)
        continue
      }
      if (result === false) return false
    }
    return true
  }
}
