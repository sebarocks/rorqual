/**
 * Ciclo de vida de las superficies en el transcript de `web-a2ui` (D322, D323).
 *
 * Cuando el agente crea o actualiza una superficie en una nueva llamada `render_ui`, la versión más
 * reciente se muestra expandida en el turno actual —sin obligar al lector a scrollear hacia arriba—
 * y cualquier tarjeta anterior de ese `surfaceId` se colapsa a una línea:
 *
 * - Si la instancia anterior quedó **congelada** por una acción (`uiSnapshot`), su bloque congelado
 *   permanece arriba dentro de su tarjeta colapsada como registro histórico y el turno actual monta
 *   una instancia viva nueva (`mount` con `reopened: true`).
 * - Si la instancia anterior seguía **viva** (por ejemplo, el usuario respondió por chat de texto o
 *   el agente emitió una segunda actualización en el mismo turno), la superficie viva se reubica y
 *   re-renderiza en el turno actual (`relocate`) y la tarjeta anterior se colapsa a una línea.
 * - `deleteSurface` retira una superficie viva (`unmount`), pero solo desvincula una congelada
 *   (`detach`) para conservar el historial.
 *
 * El mismo gestor sirve tanto en vivo como al recargar el historial en orden cronológico.
 */

/**
 * Ids de superficie únicos tocados por un lote de mensajes A2UI, en orden de aparición.
 *
 * @param {readonly unknown[]} messages
 * @returns {string[]}
 */
export function surfaceIdsOf(messages) {
  const ids = []
  if (!Array.isArray(messages)) return ids
  for (const message of messages) {
    if (!isRecord(message)) continue
    const type = Object.keys(message).find((key) => key !== "version")
    if (type === undefined) continue
    const payload = message[type]
    if (
      isRecord(payload) && typeof payload.surfaceId === "string" && !ids.includes(payload.surfaceId)
    ) {
      ids.push(payload.surfaceId)
    }
  }
  return ids
}

/**
 * Gestor puro de instancias de superficie en el transcript.
 *
 * @template T
 */
export function createSurfaceLifecycle() {
  /** @type {Map<string, { ref: T, frozen: boolean }>} */
  const entries = new Map()

  /**
   * Decide qué operación de DOM corresponde a cada superficie tocada por un lote ya aplicado al
   * store.
   *
   * - `mount` (`reopened: false`): superficie nueva; el llamador crea un bloque y lo enlaza con
   *   `bind`.
   * - `mount` (`reopened: true`, `previousRef`): la instancia anterior estaba congelada; permanece
   *   arriba colapsada como historial y el llamador monta un bloque vivo nuevo en el turno actual.
   * - `relocate` (`previousRef`): la instancia anterior seguía viva en una tarjeta previa; el
   *   llamador reubica y re-renderiza la superficie en la tarjeta actual (maximizada) y colapsa la
   *   tarjeta previa a una línea.
   * - `unmount`: `deleteSurface` sobre una superficie viva; el llamador la retira del DOM.
   * - `detach`: `deleteSurface` sobre una superficie congelada; se olvida como activa pero su
   *   bloque congelado permanece en el DOM como registro histórico.
   *
   * @param {{ surface: (id: string) => unknown }} store
   * @param {readonly unknown[]} messages
   * @returns {Array<
   *   | { kind: "mount", surfaceId: string, surface: unknown, reopened: false }
   *   | { kind: "mount", surfaceId: string, surface: unknown, reopened: true, previousRef: T }
   *   | { kind: "relocate", surfaceId: string, surface: unknown, previousRef: T }
   *   | { kind: "unmount", surfaceId: string, ref: T }
   *   | { kind: "detach", surfaceId: string, ref: T }
   * >}
   */
  function planBatch(store, messages) {
    const steps = []
    for (const id of surfaceIdsOf(messages)) {
      const surface = store.surface(id)
      const current = entries.get(id)
      if (surface === undefined) {
        if (current === undefined) continue
        entries.delete(id)
        steps.push({
          kind: current.frozen ? "detach" : "unmount",
          surfaceId: id,
          ref: current.ref,
        })
        continue
      }
      if (current === undefined) {
        steps.push({ kind: "mount", surfaceId: id, surface, reopened: false })
        continue
      }
      if (current.frozen) {
        steps.push({
          kind: "mount",
          surfaceId: id,
          surface,
          reopened: true,
          previousRef: current.ref,
        })
        continue
      }
      steps.push({
        kind: "relocate",
        surfaceId: id,
        surface,
        previousRef: current.ref,
      })
    }
    return steps
  }

  /**
   * Enlaza el bloque recién montado o reubicado como instancia viva actual de `surfaceId`.
   *
   * @param {string} surfaceId
   * @param {T} ref
   */
  function bind(surfaceId, ref) {
    entries.set(surfaceId, { ref, frozen: false })
  }

  /**
   * Marca como congelada la instancia activa de `surfaceId`. Devuelve su `ref` solo la primera vez
   * que pasa de viva a congelada; si no existe o ya estaba congelada, devuelve `undefined`.
   *
   * @param {string} surfaceId
   * @returns {T | undefined}
   */
  function freeze(surfaceId) {
    const current = entries.get(surfaceId)
    if (current === undefined || current.frozen) return undefined
    current.frozen = true
    return current.ref
  }

  /**
   * Instancia viva de `surfaceId`, o `undefined` si no existe o ya está congelada.
   *
   * @param {string} surfaceId
   * @returns {T | undefined}
   */
  function liveRef(surfaceId) {
    const current = entries.get(surfaceId)
    return current !== undefined && !current.frozen ? current.ref : undefined
  }

  /**
   * Estado actual de `surfaceId`, vivo o congelado.
   *
   * @param {string} surfaceId
   * @returns {{ ref: T, frozen: boolean } | undefined}
   */
  function active(surfaceId) {
    return entries.get(surfaceId)
  }

  /** Limpia el registro (al cambiar de sesión o reconstruir el transcript). */
  function clear() {
    entries.clear()
  }

  return {
    planBatch,
    bind,
    freeze,
    liveRef,
    active,
    clear,
    get size() {
      return entries.size
    },
  }
}

/** @param {unknown} value */
function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}
