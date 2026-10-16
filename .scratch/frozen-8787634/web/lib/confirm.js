/**
 * Confirmación en dos pasos con vencimiento.
 *
 * El estado vive aquí y no en el botón: `renderSessions` reemplaza los nodos en cada refresco, así
 * que un estado guardado en el DOM desaparecía y el botón nuevo borraba al primer clic (F4). La
 * vista consulta `isArmed` en cada render y el vencimiento avisa por `onExpire` para volver a
 * pintar. Sin DOM y con reloj y temporizador inyectables, la lógica se prueba en Deno.
 *
 * @param {{
 *   windowMs?: number,
 *   now?: () => number,
 *   schedule?: (fn: () => void, ms: number) => unknown,
 *   cancel?: (timer: unknown) => void,
 *   onExpire?: (id: string) => void,
 * }} [options]
 */
export function createConfirmation(options = {}) {
  const windowMs = options.windowMs ?? 3000
  const now = options.now ?? Date.now
  const schedule = options.schedule ?? ((fn, ms) => setTimeout(fn, ms))
  const cancel = options.cancel ?? ((timer) => clearTimeout(timer))
  const onExpire = options.onExpire ?? (() => {})
  /** @type {Map<string, { expiresAt: number, timer: unknown }>} */
  const armed = new Map()

  /** @param {string} id */
  const clear = (id) => {
    const entry = armed.get(id)
    if (entry === undefined) return
    cancel(entry.timer)
    armed.delete(id)
  }

  /** @param {string} id */
  const isArmed = (id) => {
    const entry = armed.get(id)
    if (entry === undefined) return false
    if (entry.expiresAt > now()) return true
    // Vencida pero el temporizador todavía no corrió: se limpia al consultar.
    clear(id)
    return false
  }

  return {
    isArmed,
    /**
     * Registra un clic. Devuelve `true` si confirma —segundo clic dentro de la ventana— y `false`
     * si solo arma la espera.
     *
     * @param {string} id
     */
    click(id) {
      if (isArmed(id)) {
        clear(id)
        return true
      }
      clear(id)
      const expiresAt = now() + windowMs
      const timer = schedule(() => {
        const entry = armed.get(id)
        if (entry?.expiresAt === expiresAt) {
          armed.delete(id)
          onExpire(id)
        }
      }, windowMs)
      armed.set(id, { expiresAt, timer })
      return false
    },
    /** @param {string} id */
    clear,
    clearAll() {
      for (const id of [...armed.keys()]) clear(id)
    },
  }
}
